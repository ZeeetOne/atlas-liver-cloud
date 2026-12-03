import base64
import json
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from atlas_api.main import create_app
from atlas_api.routes_internal import require_push_auth
from atlas_cloud.jobs import InMemoryJobStore, Job, JobStatus
from atlas_cloud.settings import Settings
from atlas_cloud.storage import LocalBlobStore

NOW = datetime(2026, 11, 30, 12, 0, tzinfo=UTC)


def make(tmp_path, authed=True):
    settings = Settings(signing_sa_email="sa@x", gcp_project="p", gcs_bucket="b")
    jobs = InMemoryJobStore()
    app = create_app(settings, jobs, LocalBlobStore(tmp_path), now=lambda: NOW)
    if authed:
        app.dependency_overrides[require_push_auth] = lambda: None
    return TestClient(app), jobs


def add(jobs, job_id, status, *, age=timedelta(0)):
    t = NOW - age
    jobs.create(
        Job(
            id=job_id,
            status=status,
            filename="s.nii.gz",
            size_bytes=1,
            input_path=f"uploads/{job_id}/input.nii.gz",
            created_at=t,
            started_at=t if status == JobStatus.running else None,
        )
    )


def push(object_id):
    attrs = {"eventType": "OBJECT_FINALIZE", "bucketId": "b"}
    if object_id is not None:
        attrs["objectId"] = object_id
    data = base64.b64encode(json.dumps({"name": object_id}).encode()).decode()
    return {"message": {"attributes": attrs, "data": data, "messageId": "1"}, "subscription": "s"}


def test_requires_auth_without_override(tmp_path):
    client, _ = make(tmp_path, authed=False)
    r = client.post("/internal/dlq", json=push("uploads/a/input.nii.gz"))
    assert (r.status_code, r.json()) == (401, {"detail": "unauthorized"})
    r = client.post("/internal/sweep")
    assert (r.status_code, r.json()) == (401, {"detail": "unauthorized"})


def test_dlq_fails_running_job(tmp_path):
    client, jobs = make(tmp_path)
    add(jobs, "j1", JobStatus.running)
    assert client.post("/internal/dlq", json=push("uploads/j1/input.nii.gz")).status_code == 204
    job = jobs.get("j1")
    assert job.status == JobStatus.failed
    assert job.error == "Processing failed after several attempts"
    assert job.finished_at == NOW


def test_dlq_leaves_done_and_failed_jobs(tmp_path):
    client, jobs = make(tmp_path)
    add(jobs, "d", JobStatus.done)
    add(jobs, "f", JobStatus.failed)
    jobs.update("f", error="asli")
    for jid in ("d", "f"):
        assert (
            client.post("/internal/dlq", json=push(f"uploads/{jid}/input.nii")).status_code == 204
        )
    assert jobs.get("d").status == JobStatus.done
    assert jobs.get("d").error is None
    assert jobs.get("f").error == "asli"


def test_dlq_acks_unusable_messages(tmp_path):
    client, jobs = make(tmp_path)
    add(jobs, "j1", JobStatus.running)
    for body in (
        push(None),
        push("results/j1/mask.nii.gz"),
        push("uploads/unknown/input.nii.gz"),
        {"nope": 1},
        {"message": "x"},
    ):
        assert client.post("/internal/dlq", json=body).status_code == 204
    r = client.post(
        "/internal/dlq", content=b"not json", headers={"content-type": "application/json"}
    )
    assert r.status_code == 204
    assert jobs.get("j1").status == JobStatus.running


def test_sweep_expires_stale_jobs(tmp_path):
    client, jobs = make(tmp_path)
    add(jobs, "aw", JobStatus.awaiting_upload, age=timedelta(minutes=31))
    add(jobs, "aw_new", JobStatus.awaiting_upload, age=timedelta(minutes=5))
    add(jobs, "old", JobStatus.running, age=timedelta(minutes=21))
    add(jobs, "new", JobStatus.running, age=timedelta(minutes=5))
    add(jobs, "dn", JobStatus.done, age=timedelta(hours=5))
    assert jobs.count_active() == 2
    r = client.post("/internal/sweep")
    assert (r.status_code, r.json()) == (200, {"expired": 2})
    assert jobs.get("aw").status == JobStatus.failed
    assert jobs.get("aw").error == "Upload was not completed"
    assert jobs.get("old").status == JobStatus.failed
    assert jobs.get("old").error == "Processing exceeded the time limit"
    assert jobs.get("old").finished_at == NOW
    assert jobs.get("new").status == JobStatus.running
    assert jobs.get("aw_new").status == JobStatus.awaiting_upload
    assert jobs.get("dn").status == JobStatus.done
    assert jobs.count_active() == 1
    assert client.post("/internal/sweep").json() == {"expired": 0}


def test_sweep_expires_old_queued_jobs(tmp_path):
    client, jobs = make(tmp_path)
    add(jobs, "q_old", JobStatus.queued, age=timedelta(hours=2, minutes=1))
    add(jobs, "q_new", JobStatus.queued, age=timedelta(minutes=30))
    r = client.post("/internal/sweep")
    assert (r.status_code, r.json()) == (200, {"expired": 1})
    old = jobs.get("q_old")
    assert (old.status, old.error, old.finished_at) == (
        JobStatus.failed,
        "Job waited too long in the queue",
        NOW,
    )
    assert jobs.get("q_new").status == JobStatus.queued


def test_api_factory_requires_signer(tmp_path):
    import pytest

    with pytest.raises(RuntimeError, match="SIGNING_SA_EMAIL"):
        create_app(Settings(gcp_project="p", gcs_bucket="b"), None, LocalBlobStore(tmp_path))
