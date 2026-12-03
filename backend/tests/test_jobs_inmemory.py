from datetime import UTC, datetime, timedelta

import pytest

from atlas_cloud.jobs import InMemoryJobStore, Job, JobStatus

NOW = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)


def make(job_id="j1", status=JobStatus.awaiting_upload, created=NOW, **kw) -> Job:
    return Job(
        id=job_id,
        status=status,
        filename="a.nii.gz",
        size_bytes=1,
        input_path=f"uploads/{job_id}/input.nii.gz",
        created_at=created,
        **kw,
    )


@pytest.fixture
def store():
    return InMemoryJobStore(now=lambda: NOW)


def test_create_get_update(store):
    store.create(make())
    assert store.get("j1").status == JobStatus.awaiting_upload
    assert store.get("nope") is None
    store.update("j1", stage="inference", progress=0.5)
    j = store.get("j1")
    assert j.stage == "inference" and j.progress == 0.5


def test_get_returns_copy(store):
    store.create(make())
    store.get("j1").progress = 0.9
    assert store.get("j1").progress == 0


def test_try_claim_once(store):
    store.create(make(status=JobStatus.queued))
    j = store.try_claim("j1")
    assert j.status == JobStatus.running and j.attempts == 1 and j.started_at == NOW
    assert store.try_claim("j1") is None
    assert store.try_claim("missing") is None


def test_claim_clears_stage_starts(store):
    store.create(make(status=JobStatus.queued))
    store.update("j1", stage_starts={"downloading": NOW})
    assert store.try_claim("j1").stage_starts is None


def test_try_claim_from_awaiting(store):
    store.create(make())
    assert store.try_claim("j1") is not None


def test_try_claim_not_from_done(store):
    store.create(make(status=JobStatus.done))
    assert store.try_claim("j1") is None


def test_mark_queued(store):
    store.create(make("a"))
    store.create(make("b", status=JobStatus.running))
    assert store.mark_queued("a") is True
    assert store.get("a").status == JobStatus.queued
    assert store.mark_queued("a") is False
    assert store.mark_queued("b") is False
    assert store.mark_queued("zzz") is False


def test_count_active(store):
    for i, st in enumerate(JobStatus):
        store.create(make(f"j{i}", status=st))
    assert store.count_active() == 2


def test_daily_slot(store):
    assert all(store.reserve_daily_slot("2026-01-01", 10) for _ in range(10))
    assert store.reserve_daily_slot("2026-01-01", 10) is False
    assert store.reserve_daily_slot("2026-01-02", 10) is True


def test_paused(store):
    assert store.is_paused() is False
    store.paused = True
    assert store.is_paused() is True


def test_find_stale(store):
    store.create(make("aw_old", created=NOW - timedelta(minutes=31)))
    store.create(make("aw_new", created=NOW - timedelta(minutes=29)))
    store.create(make("run_old", status=JobStatus.running, started_at=NOW - timedelta(minutes=21)))
    store.create(make("run_new", status=JobStatus.running, started_at=NOW - timedelta(minutes=19)))
    store.create(make("q_old", status=JobStatus.queued, created=NOW - timedelta(hours=2)))
    stale = store.find_stale(timedelta(minutes=20), timedelta(minutes=30), NOW)
    assert sorted(j.id for j in stale) == ["aw_old", "run_old"]


def test_find_stale_queued(store):
    store.create(
        make("q_old", status=JobStatus.queued, created=NOW - timedelta(hours=2, minutes=1))
    )
    store.create(make("q_new", status=JobStatus.queued, created=NOW - timedelta(hours=1)))
    stale = store.find_stale(
        timedelta(minutes=20), timedelta(minutes=30), NOW, queued_older_than=timedelta(hours=2)
    )
    assert [j.id for j in stale] == ["q_old"]


def test_new_fields_default_to_none():
    job = Job.model_validate(
        {
            "id": "j",
            "status": "done",
            "filename": "a.nii.gz",
            "size_bytes": 1,
            "input_path": "uploads/j/input.nii.gz",
            "created_at": NOW,
        }
    )
    assert job.uncertainty_path is None
    assert job.stage_started_at is None
    assert job.timings is None
    assert job.pipeline_info is None
