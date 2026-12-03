from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from atlas_api.main import create_app
from atlas_api.ratelimit import RateLimiter
from atlas_cloud.jobs import InMemoryJobStore, JobStatus
from atlas_cloud.paths import result_path, uncertainty_path, upload_path
from atlas_cloud.settings import Settings
from atlas_cloud.storage import LocalBlobStore

NOW = datetime(2026, 11, 30, 12, 0, tzinfo=UTC)


def make(tmp_path, **overrides):
    settings = Settings(
        signing_sa_email="sa@x",
        gcp_project="p",
        gcs_bucket="b",
        allowed_origins=["http://ui.test"],
        **overrides,
    )
    jobs = InMemoryJobStore()
    blobs = LocalBlobStore(tmp_path)
    app = create_app(settings, jobs, blobs, now=lambda: NOW)
    return TestClient(app), jobs, blobs


def create(client, filename="scan.nii.gz", size=1000, **kw):
    return client.post("/api/jobs", json={"filename": filename, "size_bytes": size}, **kw)


def test_create_job_success(tmp_path):
    client, jobs, _ = make(tmp_path)
    r = create(client)
    assert r.status_code == 201
    body = r.json()
    assert body["upload_method"] == "PUT"
    assert body["upload_headers"]["Content-Type"] == "application/octet-stream"
    assert body["expires_in"] == 900
    assert body["upload_url"]
    job = jobs.get(body["job_id"])
    assert job.status == JobStatus.awaiting_upload
    assert job.input_path == f"uploads/{job.id}/input.nii.gz"
    assert job.filename == "scan.nii.gz"
    assert job.created_at == NOW
    assert job.expire_at == NOW + timedelta(days=7)


def test_create_job_nii_extension(tmp_path):
    client, jobs, _ = make(tmp_path)
    job_id = create(client, filename="SCAN.NII").json()["job_id"]
    assert jobs.get(job_id).input_path == f"uploads/{job_id}/input.nii"


def test_paused(tmp_path):
    client, jobs, _ = make(tmp_path)
    jobs.paused = True
    r = create(client)
    assert (r.status_code, r.json()) == (503, {"detail": "service_paused"})
    assert client.get("/api/status").json() == {"paused": True}


def test_invalid_extension(tmp_path):
    client, _, _ = make(tmp_path)
    r = create(client, filename="scan.dcm")
    assert (r.status_code, r.json()) == (400, {"detail": "invalid_extension"})


def test_file_too_large(tmp_path):
    client, _, _ = make(tmp_path, max_upload_bytes=100)
    r = create(client, size=101)
    assert (r.status_code, r.json()) == (413, {"detail": "file_too_large"})


@pytest.mark.parametrize(
    "body", [{"filename": "", "size_bytes": 5}, {"filename": "a.nii", "size_bytes": 0}]
)
def test_validation(tmp_path, body):
    client, _, _ = make(tmp_path)
    assert client.post("/api/jobs", json=body).status_code == 422


def test_rate_limited_per_ip(tmp_path):
    client, _, _ = make(tmp_path, daily_job_quota=100, max_active_jobs=100)
    for _ in range(10):
        assert create(client, headers={"X-Forwarded-For": "1.1.1.1"}).status_code == 201
    r = create(client, headers={"X-Forwarded-For": "1.1.1.1"})
    assert (r.status_code, r.json()) == (429, {"detail": "rate_limited"})
    assert create(client, headers={"X-Forwarded-For": "2.2.2.2"}).status_code == 201


def test_spoofed_left_xff_entries_share_one_bucket(tmp_path):
    client, _, _ = make(tmp_path, daily_job_quota=100, max_active_jobs=100)
    codes = [
        create(client, headers={"X-Forwarded-For": f"10.0.0.{i}, 1.2.3.4"}).status_code
        for i in range(11)
    ]
    assert codes == [201] * 10 + [429]


def test_rate_limiter_window_slides():
    t = [0.0]
    rl = RateLimiter(limit=2, window=60, clock=lambda: t[0])
    assert rl.allow("a") and rl.allow("a") and not rl.allow("a")
    t[0] = 61
    assert rl.allow("a")


def test_busy(tmp_path):
    client, jobs, _ = make(tmp_path, max_active_jobs=1)
    jid = create(client).json()["job_id"]
    jobs.mark_queued(jid)
    r = create(client)
    assert (r.status_code, r.json()) == (503, {"detail": "busy"})


def test_daily_quota_and_rejections_do_not_consume(tmp_path):
    client, _, _ = make(tmp_path, daily_job_quota=1, max_upload_bytes=100)
    # rejected earlier in the order -> must not burn the quota
    assert create(client, size=101).status_code == 413
    assert create(client, filename="x.txt").status_code == 400
    assert create(client, size=10).status_code == 201
    r = create(client, size=10)
    assert (r.status_code, r.json()) == (429, {"detail": "daily_quota_reached"})


def test_daily_quota_uses_clock_day(tmp_path):
    settings = Settings(signing_sa_email="sa@x", gcp_project="p", gcs_bucket="b", daily_job_quota=1)
    jobs = InMemoryJobStore()
    clock = [NOW]
    client = TestClient(create_app(settings, jobs, LocalBlobStore(tmp_path), now=lambda: clock[0]))
    assert create(client).status_code == 201
    assert create(client).status_code == 429
    clock[0] = NOW + timedelta(days=1)
    assert create(client).status_code == 201


def test_uploaded_flow(tmp_path):
    client, jobs, blobs = make(tmp_path)
    jid = create(client).json()["job_id"]
    r = client.post(f"/api/jobs/{jid}/uploaded")
    assert (r.status_code, r.json()) == (409, {"detail": "upload_missing"})
    path = jobs.get(jid).input_path
    (tmp_path / path).parent.mkdir(parents=True)
    (tmp_path / path).write_bytes(b"x" * 1000)
    r = client.post(f"/api/jobs/{jid}/uploaded")
    assert (r.status_code, r.json()) == (200, {"status": "queued"})
    assert jobs.get(jid).status == JobStatus.queued
    assert blobs.exists(path)


def _put(tmp_path, jobs, jid, n):
    path = jobs.get(jid).input_path
    (tmp_path / path).parent.mkdir(parents=True)
    (tmp_path / path).write_bytes(b"x" * n)
    return tmp_path / path


def test_uploaded_oversize_deletes_and_fails(tmp_path):
    client, jobs, _ = make(tmp_path, max_upload_bytes=5)
    jid = create(client, size=5).json()["job_id"]
    f = _put(tmp_path, jobs, jid, 6)
    r = client.post(f"/api/jobs/{jid}/uploaded")
    assert (r.status_code, r.json()) == (413, {"detail": "file_too_large"})
    assert not f.exists()
    job = jobs.get(jid)
    assert job.status == JobStatus.failed and job.error == "Uploaded file size does not match"


def test_uploaded_size_mismatch_deletes_and_fails(tmp_path):
    client, jobs, _ = make(tmp_path)
    jid = create(client, size=10).json()["job_id"]
    f = _put(tmp_path, jobs, jid, 4)
    r = client.post(f"/api/jobs/{jid}/uploaded")
    assert (r.status_code, r.json()) == (400, {"detail": "size_mismatch"})
    assert not f.exists()
    job = jobs.get(jid)
    assert job.status == JobStatus.failed and job.error == "Uploaded file size does not match"


def test_uploaded_unknown_job(tmp_path):
    client, _, _ = make(tmp_path)
    assert client.post(f"/api/jobs/{'a' * 32}/uploaded").status_code == 404


def test_put_url_requires_content_length_range(tmp_path):
    client, _, _ = make(tmp_path, max_upload_bytes=123)
    body = create(client, size=10).json()
    assert body["upload_headers"] == {
        "Content-Type": "application/octet-stream",
        "x-goog-content-length-range": "0,123",
    }


def test_filename_too_long(tmp_path):
    client, _, _ = make(tmp_path)
    assert create(client, filename="a" * 256 + ".nii").status_code == 422


def test_get_job_running_vs_done(tmp_path):
    client, jobs, _ = make(tmp_path)
    jid = create(client).json()["job_id"]
    jobs.update(jid, status=JobStatus.running, stage="inference", progress=0.5)
    body = client.get(f"/api/jobs/{jid}").json()
    assert body["status"] == "running" and body["stage"] == "inference"
    assert body["progress"] == 0.5 and body["filename"] == "scan.nii.gz"
    assert body["created_at"] == "2026-11-30T12:00:00+00:00"
    assert "mask_url" not in body and "input_url" not in body

    jobs.update(
        jid,
        status=JobStatus.done,
        mask_path=result_path(jid),
        summary={"liver_ml": 1.0},
        finished_at=NOW,
    )
    body = client.get(f"/api/jobs/{jid}").json()
    assert body["status"] == "done" and body["summary"] == {"liver_ml": 1.0}
    assert body["mask_url"] and body["input_url"]
    assert body["finished_at"] == "2026-11-30T12:00:00+00:00"


def test_get_job_stage_starts_iso(tmp_path):
    client, jobs, _ = make(tmp_path)
    jid = create(client).json()["job_id"]
    assert client.get(f"/api/jobs/{jid}").json()["stage_starts"] is None
    jobs.update(jid, stage_starts={"downloading": NOW})
    assert client.get(f"/api/jobs/{jid}").json()["stage_starts"] == {
        "downloading": "2026-11-30T12:00:00+00:00"
    }


def test_get_job_new_fields_and_uncertainty_url(tmp_path):
    client, jobs, _ = make(tmp_path)
    jid = create(client, filename="My Scan.nii.gz").json()["job_id"]
    body = client.get(f"/api/jobs/{jid}").json()
    for key in (
        "started_at",
        "stage_started_at",
        "stage_starts",
        "timings",
        "pipeline_info",
        "model_epoch",
    ):
        assert key in body and body[key] is None

    jobs.update(jid, status=JobStatus.done, mask_path=result_path(jid), summary={}, finished_at=NOW)
    assert "uncertainty_url" not in client.get(f"/api/jobs/{jid}").json()

    jobs.update(
        jid,
        uncertainty_path=uncertainty_path(jid),
        started_at=NOW,
        stage_started_at=NOW,
        timings={"inference": 1.5},
        pipeline_info={"patch": [48, 192, 224]},
        model_epoch=7,
    )
    body = client.get(f"/api/jobs/{jid}").json()
    assert body["uncertainty_url"] and "My_Scan_uncertainty.nii.gz" in body["uncertainty_url"]
    assert body["started_at"] == "2026-11-30T12:00:00+00:00"
    assert body["stage_started_at"] == "2026-11-30T12:00:00+00:00"
    assert body["timings"] == {"inference": 1.5}
    assert body["pipeline_info"] == {"patch": [48, 192, 224]}
    assert body["model_epoch"] == 7


def test_get_unknown_job(tmp_path):
    client, _, _ = make(tmp_path)
    r = client.get(f"/api/jobs/{'a' * 32}")
    assert (r.status_code, r.json()) == (404, {"detail": "not_found"})


def test_health_and_status(tmp_path):
    client, _, _ = make(tmp_path)
    assert client.get("/api/healthz").json() == {"ok": True}
    assert client.get("/api/status").json() == {"paused": False}


def test_cors(tmp_path):
    client, _, _ = make(tmp_path)
    r = client.options(
        "/api/jobs",
        headers={"Origin": "http://ui.test", "Access-Control-Request-Method": "POST"},
    )
    assert r.headers["access-control-allow-origin"] == "http://ui.test"
    r = client.get("/api/healthz", headers={"Origin": "http://evil.test"})
    assert "access-control-allow-origin" not in r.headers


def test_signer_header_mutation_does_not_leak_into_upload_headers(tmp_path):
    class MutatingBlobs(LocalBlobStore):
        def signed_put_url(self, path, content_type, expires, headers=None):
            headers["Host"] = "storage.googleapis.com"
            return super().signed_put_url(path, content_type, expires, headers=headers)

    settings = Settings(
        signing_sa_email="sa@x", gcp_project="p", gcs_bucket="b", allowed_origins=["http://ui.test"]
    )
    app = create_app(settings, InMemoryJobStore(), MutatingBlobs(tmp_path), now=lambda: NOW)
    body = create(TestClient(app)).json()
    assert "Host" not in body["upload_headers"]
    assert "x-goog-content-length-range" in body["upload_headers"]


def test_done_job_mask_url_carries_download_name_only_for_mask(tmp_path):
    calls = []

    class Recording(LocalBlobStore):
        def signed_get_url(self, path, expires, download_name=None):
            calls.append((path, download_name))
            return super().signed_get_url(path, expires, download_name)

    settings = Settings(
        signing_sa_email="sa@x", gcp_project="p", gcs_bucket="b", allowed_origins=["http://ui.test"]
    )
    jobs = InMemoryJobStore()
    app = create_app(settings, jobs, Recording(tmp_path), now=lambda: NOW)
    client = TestClient(app)
    jid = create(client, filename="My Scan.NII.GZ").json()["job_id"]
    jobs.update(jid, status=JobStatus.done, mask_path=result_path(jid), summary={}, finished_at=NOW)
    client.get(f"/api/jobs/{jid}")
    assert calls == [(upload_path(jid, ".nii.gz"), None), (result_path(jid), "My_Scan_mask.nii.gz")]


class SpyStore(InMemoryJobStore):
    def __init__(self):
        super().__init__()
        self.calls: list[str] = []

    def get(self, job_id):
        self.calls.append(f"get:{job_id}")
        return super().get(job_id)

    def is_paused(self):
        self.calls.append("is_paused")
        return super().is_paused()


def make_spy(tmp_path, monotonic=None):
    settings = Settings(signing_sa_email="sa@x", gcp_project="p", gcs_bucket="b")
    jobs = SpyStore()
    kw = {"monotonic": monotonic} if monotonic else {}
    app = create_app(settings, jobs, LocalBlobStore(tmp_path), now=lambda: NOW, **kw)
    return TestClient(app), jobs


@pytest.mark.parametrize("bad", ["nope", "__x__", "A" * 32, "a" * 31, "a" * 33, "%2E%2E"])
def test_invalid_job_id_is_404_without_touching_store(tmp_path, bad):
    client, jobs = make_spy(tmp_path)
    for r in (client.get(f"/api/jobs/{bad}"), client.post(f"/api/jobs/{bad}/uploaded")):
        assert (r.status_code, r.json()) == (404, {"detail": "not_found"})
    assert jobs.calls == []


def test_valid_job_id_reaches_store(tmp_path):
    client, jobs = make_spy(tmp_path)
    assert client.get(f"/api/jobs/{'a' * 32}").status_code == 404
    assert jobs.calls == [f"get:{'a' * 32}"]


def test_status_has_cache_control(tmp_path):
    client, _ = make_spy(tmp_path)
    r = client.get("/api/status")
    assert r.headers["cache-control"] == "public, max-age=30"


def test_paused_flag_is_cached_for_20s(tmp_path):
    t = [0.0]
    client, jobs = make_spy(tmp_path, monotonic=lambda: t[0])
    for _ in range(3):
        assert client.get("/api/status").json() == {"paused": False}
    assert create(client).status_code == 201
    assert jobs.calls.count("is_paused") == 1
    jobs.paused = True
    t[0] = 19.9
    assert client.get("/api/status").json() == {"paused": False}
    t[0] = 20.0
    assert client.get("/api/status").json() == {"paused": True}
    assert create(client).status_code == 503
    assert jobs.calls.count("is_paused") == 2
