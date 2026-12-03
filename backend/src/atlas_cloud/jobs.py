"""Job model and stores (in-memory for tests/dev, Firestore for production).

Time handling: stores take an injectable clock ``now: Callable[[], datetime]``
(UTC, tz-aware) used for ``started_at``; ``find_stale`` also receives ``now`` explicitly.
"""

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from typing import Any, Protocol

from pydantic import BaseModel


class JobStatus(StrEnum):
    awaiting_upload = "awaiting_upload"
    queued = "queued"
    running = "running"
    done = "done"
    failed = "failed"


ACTIVE_STATUSES = (JobStatus.queued, JobStatus.running)
CLAIMABLE_STATUSES = (JobStatus.awaiting_upload, JobStatus.queued)


class Job(BaseModel):
    id: str
    status: JobStatus
    stage: str | None = None
    progress: float = 0.0
    filename: str
    size_bytes: int
    input_path: str
    mask_path: str | None = None
    uncertainty_path: str | None = None
    stage_started_at: datetime | None = None
    stage_starts: dict[str, datetime] | None = None
    timings: dict[str, float] | None = None
    pipeline_info: dict | None = None
    summary: dict | None = None
    error: str | None = None
    attempts: int = 0
    model_epoch: int | None = None
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
    expire_at: datetime | None = None


class JobStore(Protocol):
    def create(self, job: Job) -> None: ...
    def get(self, job_id: str) -> Job | None: ...
    def update(self, job_id: str, **fields: Any) -> None: ...
    def try_claim(self, job_id: str) -> Job | None: ...
    def mark_queued(self, job_id: str) -> bool: ...
    def count_active(self) -> int: ...
    def reserve_daily_slot(self, day: str, limit: int) -> bool: ...
    def is_paused(self) -> bool: ...
    def find_stale(
        self,
        running_older_than: timedelta,
        awaiting_older_than: timedelta,
        now: datetime,
        queued_older_than: timedelta | None = None,
    ) -> list[Job]: ...


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _is_stale(
    job: Job,
    running_older_than: timedelta,
    awaiting_older_than: timedelta,
    now: datetime,
    queued_older_than: timedelta | None = None,
) -> bool:
    if job.status == JobStatus.running:
        return job.started_at is not None and job.started_at < now - running_older_than
    if job.status == JobStatus.awaiting_upload:
        return job.created_at < now - awaiting_older_than
    if job.status == JobStatus.queued:
        return queued_older_than is not None and job.created_at < now - queued_older_than
    return False


class InMemoryJobStore:
    def __init__(self, now: Callable[[], datetime] = _utcnow) -> None:
        self._now = now
        self._jobs: dict[str, Job] = {}
        self._counters: dict[str, int] = {}
        self.paused = False

    def create(self, job: Job) -> None:
        self._jobs[job.id] = job.model_copy(deep=True)

    def get(self, job_id: str) -> Job | None:
        job = self._jobs.get(job_id)
        return job.model_copy(deep=True) if job else None

    def update(self, job_id: str, **fields: Any) -> None:
        job = self._jobs[job_id]
        self._jobs[job_id] = Job.model_validate({**job.model_dump(), **fields})

    def try_claim(self, job_id: str) -> Job | None:
        job = self._jobs.get(job_id)
        if job is None or job.status not in CLAIMABLE_STATUSES:
            return None
        self.update(
            job_id,
            status=JobStatus.running,
            attempts=job.attempts + 1,
            started_at=self._now(),
            stage_starts=None,
        )
        return self.get(job_id)

    def mark_queued(self, job_id: str) -> bool:
        job = self._jobs.get(job_id)
        if job is None or job.status != JobStatus.awaiting_upload:
            return False
        self.update(job_id, status=JobStatus.queued)
        return True

    def count_active(self) -> int:
        return sum(1 for j in self._jobs.values() if j.status in ACTIVE_STATUSES)

    def reserve_daily_slot(self, day: str, limit: int) -> bool:
        count = self._counters.get(day, 0)
        if count >= limit:
            return False
        self._counters[day] = count + 1
        return True

    def is_paused(self) -> bool:
        return self.paused

    def find_stale(
        self,
        running_older_than: timedelta,
        awaiting_older_than: timedelta,
        now: datetime,
        queued_older_than: timedelta | None = None,
    ) -> list[Job]:
        return [
            j.model_copy(deep=True)
            for j in self._jobs.values()
            if _is_stale(j, running_older_than, awaiting_older_than, now, queued_older_than)
        ]


class FirestoreJobStore:
    def __init__(
        self,
        project: str,
        database: str = "(default)",
        now: Callable[[], datetime] = _utcnow,
    ) -> None:
        from google.cloud import firestore

        self._fs = firestore
        self._db = firestore.Client(project=project, database=database)
        self._now = now

    @property
    def _jobs(self):
        return self._db.collection("jobs")

    @staticmethod
    def _to_job(snap) -> Job:
        return Job.model_validate({**snap.to_dict(), "id": snap.id})

    def create(self, job: Job) -> None:
        data = job.model_dump(mode="python", exclude={"id"})
        self._jobs.document(job.id).set(data)

    def get(self, job_id: str) -> Job | None:
        snap = self._jobs.document(job_id).get()
        return self._to_job(snap) if snap.exists else None

    def update(self, job_id: str, **fields: Any) -> None:
        self._jobs.document(job_id).update(fields)

    def try_claim(self, job_id: str) -> Job | None:
        ref = self._jobs.document(job_id)
        now = self._now()

        @self._fs.transactional
        def txn(transaction) -> bool:
            snap = ref.get(transaction=transaction)
            if not snap.exists:
                return False
            data = snap.to_dict()
            if data["status"] not in CLAIMABLE_STATUSES:
                return False
            transaction.update(
                ref,
                {
                    "status": JobStatus.running.value,
                    "attempts": data.get("attempts", 0) + 1,
                    "started_at": now,
                    "stage_starts": None,
                },
            )
            return True

        return self.get(job_id) if txn(self._db.transaction()) else None

    def mark_queued(self, job_id: str) -> bool:
        ref = self._jobs.document(job_id)

        @self._fs.transactional
        def txn(transaction) -> bool:
            snap = ref.get(transaction=transaction)
            if not snap.exists or snap.to_dict()["status"] != JobStatus.awaiting_upload:
                return False
            transaction.update(ref, {"status": JobStatus.queued.value})
            return True

        return txn(self._db.transaction())

    def count_active(self) -> int:
        from google.cloud.firestore_v1.base_query import FieldFilter

        query = self._jobs.where(
            filter=FieldFilter("status", "in", [s.value for s in ACTIVE_STATUSES])
        )
        result = query.count().get()
        return int(result[0][0].value)

    def reserve_daily_slot(self, day: str, limit: int) -> bool:
        ref = self._db.collection("counters").document(day)

        @self._fs.transactional
        def txn(transaction) -> bool:
            snap = ref.get(transaction=transaction)
            count = snap.to_dict().get("count", 0) if snap.exists else 0
            if count >= limit:
                return False
            transaction.set(ref, {"count": count + 1})
            return True

        return txn(self._db.transaction())

    def is_paused(self) -> bool:
        snap = self._db.collection("config").document("service").get()
        return bool(snap.exists and snap.to_dict().get("paused", False))

    def find_stale(
        self,
        running_older_than: timedelta,
        awaiting_older_than: timedelta,
        now: datetime,
        queued_older_than: timedelta | None = None,
    ) -> list[Job]:
        from google.cloud.firestore_v1.base_query import FieldFilter

        running = self._jobs.where(
            filter=FieldFilter("status", "==", JobStatus.running.value)
        ).where(filter=FieldFilter("started_at", "<", now - running_older_than))
        awaiting = self._jobs.where(
            filter=FieldFilter("status", "==", JobStatus.awaiting_upload.value)
        ).where(filter=FieldFilter("created_at", "<", now - awaiting_older_than))
        queries = [running, awaiting]
        if queued_older_than is not None:
            queries.append(
                self._jobs.where(filter=FieldFilter("status", "==", JobStatus.queued.value)).where(
                    filter=FieldFilter("created_at", "<", now - queued_older_than)
                )
            )
        return [self._to_job(s) for q in queries for s in q.stream()]
