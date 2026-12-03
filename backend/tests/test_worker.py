import base64
import json
from datetime import UTC, datetime, timedelta

import numpy as np
import pytest
import SimpleITK as sitk
from fastapi.testclient import TestClient
from torch import nn

from atlas_cloud.jobs import InMemoryJobStore, Job, JobStatus
from atlas_cloud.settings import Settings
from atlas_cloud.storage import LocalBlobStore
from atlas_seg.checkpoint import LoadedModel
from atlas_seg.errors import InvalidInputError
from atlas_seg.pipeline import Summary
from atlas_worker import runner
from atlas_worker.main import create_app, require_push_auth

NOW = datetime(2026, 11, 30, 12, 0, tzinfo=UTC)
SUMMARY = Summary(
    liver_ml=1.0, tumor_ml=0.5, tumor_burden_pct=33.3, shape=[1, 2, 3], spacing=[1.0] * 3
)
INFO = {
    "input_shape": [2, 3, 4],
    "input_spacing": [1.0, 1.0, 1.0],
    "crop_shape": [2, 3, 4],
    "resampled_shape": [1, 2, 3],
    "target_spacing": [3.0, 1.04, 1.04],
    "patch": [16, 32, 32],
    "n_windows": 1,
}


def _loaded() -> LoadedModel:
    return LoadedModel(model=nn.Conv3d(1, 3, 1), patch=(16, 32, 32), epoch=7, arch="dummy")


def make(tmp_path, *, authed=True, max_upload_bytes=200 * 1024 * 1024):
    settings = Settings(gcp_project="p", gcs_bucket="b", max_upload_bytes=max_upload_bytes)
    jobs = InMemoryJobStore()
    blobs = LocalBlobStore(tmp_path / "blobs")
    app = create_app(settings, jobs, blobs, loaded=_loaded(), now=lambda: NOW)
    if authed:
        app.dependency_overrides[require_push_auth] = lambda: None
    return TestClient(app), jobs, blobs


def add(jobs, blobs, job_id="j1", status=JobStatus.queued, ext=".nii.gz", data=b"abc"):
    path = f"uploads/{job_id}/input{ext}"
    jobs.create(
        Job(
            id=job_id,
            status=status,
            filename=f"s{ext}",
            size_bytes=len(data or b""),
            input_path=path,
            created_at=NOW,
        )
    )
    if data is not None:
        target = blobs.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)


def push(object_id, event="OBJECT_FINALIZE"):
    attrs = {"eventType": event, "bucketId": "b", "objectId": object_id}
    data = base64.b64encode(json.dumps({"name": object_id}).encode()).decode()
    return {"message": {"attributes": attrs, "data": data, "messageId": "1"}, "subscription": "s"}


def post(client, object_id, **kw):
    return client.post("/pubsub/push", json=push(object_id, **kw))


def fake_segment(calls=None, exc=None):
    def _segment(image_path, loaded, device, on_stage=None, on_progress=None, on_info=None):
        if calls is not None:
            calls.append(image_path.name)
        if exc:
            raise exc
        on_stage("preprocessing")
        if on_info:
            on_info(INFO)
        on_stage("inference")
        for p in (0.05, 0.12, 0.15, 0.3, 0.5, 1.0):
            on_progress(p)
        on_stage("postprocessing")
        mask = sitk.GetImageFromArray(np.zeros((2, 3, 4), np.uint8))
        unc = sitk.GetImageFromArray(np.zeros((2, 3, 4), np.float32))
        return mask, unc, SUMMARY

    return _segment


def test_push_requires_auth(tmp_path):
    client, _, _ = make(tmp_path, authed=False)
    r = post(client, "uploads/j1/input.nii.gz")
    assert (r.status_code, r.json()) == (401, {"detail": "unauthorized"})


def test_healthz(tmp_path):
    client, _, _ = make(tmp_path)
    assert client.get("/healthz").json() == {"status": "ok"}


def test_push_processes_job(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "segment", fake_segment())
    client, jobs, blobs = make(tmp_path)
    add(jobs, blobs)
    assert post(client, "uploads/j1/input.nii.gz").status_code == 204
    job = jobs.get("j1")
    assert job.status == JobStatus.done
    assert job.mask_path == "results/j1/mask.nii.gz"
    assert blobs.exists("results/j1/mask.nii.gz")
    assert job.summary == SUMMARY.to_dict()
    assert job.model_epoch == 7
    assert job.progress == 1.0
    assert job.finished_at == NOW


def test_records_timings_and_info(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "segment", fake_segment())
    ticks = iter(range(1000))
    settings = Settings(gcp_project="p", gcs_bucket="b")
    jobs = InMemoryJobStore()
    blobs = LocalBlobStore(tmp_path / "blobs")
    clock = lambda: datetime(2026, 11, 30, tzinfo=UTC) + timedelta(seconds=next(ticks))
    app = create_app(settings, jobs, blobs, loaded=_loaded(), now=clock)
    app.dependency_overrides[require_push_auth] = lambda: None
    client = TestClient(app)
    add(jobs, blobs)
    stage_updates = []
    orig = jobs.update

    def spy(job_id, **fields):
        if fields.get("stage"):
            stage_updates.append(fields)
        orig(job_id, **fields)

    jobs.update = spy
    assert post(client, "uploads/j1/input.nii.gz").status_code == 204
    job = jobs.get("j1")
    assert job.status == JobStatus.done
    assert set(job.timings) == {
        "downloading",
        "preprocessing",
        "inference",
        "postprocessing",
        "uploading",
    }
    assert all(v >= 0 for v in job.timings.values())
    assert job.pipeline_info == INFO
    assert job.uncertainty_path == "results/j1/uncertainty.nii.gz"
    assert blobs.exists("results/j1/uncertainty.nii.gz")
    assert stage_updates and all("stage_started_at" in f for f in stage_updates)


def test_stage_starts_recorded(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "segment", fake_segment())
    ticks = iter(range(1000))
    jobs = InMemoryJobStore()
    blobs = LocalBlobStore(tmp_path / "blobs")
    clock = lambda: datetime(2026, 11, 30, tzinfo=UTC) + timedelta(seconds=next(ticks))
    app = create_app(
        Settings(gcp_project="p", gcs_bucket="b"), jobs, blobs, loaded=_loaded(), now=clock
    )
    app.dependency_overrides[require_push_auth] = lambda: None
    client = TestClient(app)
    add(jobs, blobs)
    stage_updates = []
    orig = jobs.update

    def spy(job_id, **fields):
        if fields.get("stage"):
            stage_updates.append(fields)
        orig(job_id, **fields)

    jobs.update = spy
    assert post(client, "uploads/j1/input.nii.gz").status_code == 204
    assert stage_updates and all("stage_starts" in f for f in stage_updates)
    last = stage_updates[-1]["stage_starts"]
    assert list(last) == [
        "downloading",
        "preprocessing",
        "inference",
        "postprocessing",
        "uploading",
    ]
    values = list(last.values())
    assert values == sorted(values)


def test_nii_extension_is_preserved_in_workdir(tmp_path, monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(runner, "segment", fake_segment(calls))
    client, jobs, blobs = make(tmp_path)
    add(jobs, blobs, ext=".nii")
    post(client, "uploads/j1/input.nii")
    assert calls == ["input.nii"]


def test_progress_updates_throttled(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "segment", fake_segment())
    client, jobs, blobs = make(tmp_path)
    writes: list[float] = []
    orig = jobs.update

    def spy(job_id, **fields):
        if "progress" in fields:
            writes.append(fields["progress"])
        orig(job_id, **fields)

    jobs.update = spy
    add(jobs, blobs)
    post(client, "uploads/j1/input.nii.gz")
    # 0.05 and 0.15 skipped (< 0.1 since last write)
    assert writes[:4] == [0.12, 0.3, 0.5, 1.0]


@pytest.mark.parametrize("status", [JobStatus.running, JobStatus.done])
def test_duplicate_push_is_noop(tmp_path, monkeypatch, status):
    calls: list[str] = []
    monkeypatch.setattr(runner, "segment", fake_segment(calls))
    client, jobs, blobs = make(tmp_path)
    add(jobs, blobs, status=status)
    assert post(client, "uploads/j1/input.nii.gz").status_code == 204
    assert calls == []
    assert jobs.get("j1").status == status


def test_invalid_input_marks_failed(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "segment", fake_segment(exc=InvalidInputError("Volume kosong")))
    client, jobs, blobs = make(tmp_path)
    add(jobs, blobs)
    assert post(client, "uploads/j1/input.nii.gz").status_code == 204
    job = jobs.get("j1")
    assert (job.status, job.error) == (JobStatus.failed, "Volume kosong")
    assert job.finished_at == NOW


def test_unexpected_error_marks_failed_and_logs(tmp_path, monkeypatch, caplog):
    monkeypatch.setattr(runner, "segment", fake_segment(exc=RuntimeError("boom")))
    client, jobs, blobs = make(tmp_path)
    add(jobs, blobs)
    assert post(client, "uploads/j1/input.nii.gz").status_code == 204
    job = jobs.get("j1")
    assert (job.status, job.error) == (JobStatus.failed, "Internal error while processing the scan")
    rec = [r for r in caplog.records if r.exc_info]
    assert rec and "j1" in rec[0].getMessage()


def test_claim_error_returns_5xx_for_pubsub_retry(tmp_path, monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(runner, "segment", fake_segment(calls))
    client, jobs, blobs = make(tmp_path)
    add(jobs, blobs)

    def boom(job_id):
        raise RuntimeError("firestore unavailable")

    monkeypatch.setattr(jobs, "try_claim", boom)
    r = TestClient(client.app, raise_server_exceptions=False).post(
        "/pubsub/push", json=push("uploads/j1/input.nii.gz")
    )
    assert r.status_code == 500
    assert calls == []
    assert jobs.get("j1").status == JobStatus.queued


def test_missing_or_oversized_file_fails(tmp_path, monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(runner, "segment", fake_segment(calls))
    client, jobs, blobs = make(tmp_path, max_upload_bytes=2)
    add(jobs, blobs, "big", data=b"abcdef")
    add(jobs, blobs, "gone", data=None)
    for jid in ("big", "gone"):
        assert post(client, f"uploads/{jid}/input.nii.gz").status_code == 204
        job = jobs.get(jid)
        assert (job.status, job.error) == (JobStatus.failed, "Uploaded file size does not match")
    assert calls == []


def test_ignores_non_upload_objects_and_other_events(tmp_path, monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(runner, "segment", fake_segment(calls))
    client, jobs, blobs = make(tmp_path)
    add(jobs, blobs)
    for body in (
        push("results/j1/mask.nii.gz"),
        push("uploads/j1/input.nii.gz", event="OBJECT_DELETE"),
        {"message": {}},
    ):
        assert client.post("/pubsub/push", json=body).status_code == 204
    assert calls == []
    assert jobs.get("j1").status == JobStatus.queued


def test_end_to_end_with_real_pipeline(tmp_path):
    rng = np.random.default_rng(0)
    arr = rng.uniform(1, 100, (12, 30, 40)).astype(np.float32)
    img = sitk.GetImageFromArray(arr)
    img.SetSpacing((1.5, 1.2, 3.0))
    src = tmp_path / "src.nii.gz"
    sitk.WriteImage(img, str(src))

    client, jobs, blobs = make(tmp_path)
    add(jobs, blobs, data=src.read_bytes())
    assert post(client, "uploads/j1/input.nii.gz").status_code == 204

    job = jobs.get("j1")
    assert job.status == JobStatus.done, job.error
    assert set(job.summary) == {
        "liver_ml",
        "tumor_ml",
        "tumor_burden_pct",
        "shape",
        "spacing",
        "confidence",
    }
    mask = sitk.ReadImage(str(blobs.root / "results/j1/mask.nii.gz"))
    assert mask.GetSize() == img.GetSize()
    assert mask.GetPixelID() == sitk.sitkUInt8


def test_torch_threads_explicit_setting_wins(monkeypatch):
    from atlas_worker import main as worker_main

    monkeypatch.setattr(worker_main, "_affinity_count", lambda: 8)
    monkeypatch.setattr(worker_main, "_cgroup_cpu_limit", lambda: 2)
    assert worker_main.torch_threads(4) == 4


def test_torch_threads_auto_respects_cgroup_quota(monkeypatch):
    from atlas_worker import main as worker_main

    monkeypatch.setattr(worker_main, "_affinity_count", lambda: 8)
    monkeypatch.setattr(worker_main, "_cgroup_cpu_limit", lambda: 4)
    assert worker_main.torch_threads(0) == 4


def test_torch_threads_auto_without_quota_uses_affinity(monkeypatch):
    from atlas_worker import main as worker_main

    monkeypatch.setattr(worker_main, "_affinity_count", lambda: 6)
    monkeypatch.setattr(worker_main, "_cgroup_cpu_limit", lambda: None)
    assert worker_main.torch_threads(0) == 6


@pytest.mark.parametrize(
    ("cpu_max", "expected"),
    [("400000 100000\n", 4), ("150000 100000\n", 2), ("max 100000\n", None), ("garbage", None)],
)
def test_cgroup_v2_cpu_max_parsing(tmp_path, cpu_max, expected):
    from atlas_worker import main as worker_main

    (tmp_path / "cpu.max").write_text(cpu_max)
    assert worker_main._cgroup_cpu_limit(root=tmp_path) == expected


def test_cgroup_v1_quota_parsing(tmp_path):
    from atlas_worker import main as worker_main

    (tmp_path / "cpu").mkdir()
    (tmp_path / "cpu" / "cpu.cfs_quota_us").write_text("400000\n")
    (tmp_path / "cpu" / "cpu.cfs_period_us").write_text("100000\n")
    assert worker_main._cgroup_cpu_limit(root=tmp_path) == 4
    (tmp_path / "cpu" / "cpu.cfs_quota_us").write_text("-1\n")
    assert worker_main._cgroup_cpu_limit(root=tmp_path) is None


def test_cgroup_missing_files(tmp_path):
    from atlas_worker import main as worker_main

    assert worker_main._cgroup_cpu_limit(root=tmp_path) is None


def test_cgroup_v2_zero_period_is_unlimited(tmp_path):
    from atlas_worker import main as worker_main

    (tmp_path / "cpu.max").write_text("400000 0\n")
    assert worker_main._cgroup_cpu_limit(root=tmp_path) is None


def test_worker_threads_rejects_negative():
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        Settings(gcp_project="p", gcs_bucket="b", worker_threads=-1)
