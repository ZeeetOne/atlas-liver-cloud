"""Internal endpoints called by Pub/Sub (DLQ push) and Cloud Scheduler (sweep)."""

from datetime import timedelta

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response

from atlas_cloud.auth import verify_push_token
from atlas_cloud.jobs import JobStatus
from atlas_cloud.paths import parse_upload_path
from atlas_cloud.pubsub import push_object_id

router = APIRouter(prefix="/internal")

RUNNING_TIMEOUT = timedelta(minutes=20)
AWAITING_UPLOAD_TIMEOUT = timedelta(minutes=30)
QUEUED_TIMEOUT = timedelta(hours=2)

DLQ_ERROR = "Processing failed after several attempts"
RUNNING_ERROR = "Processing exceeded the time limit"
AWAITING_ERROR = "Upload was not completed"
QUEUED_ERROR = "Job waited too long in the queue"

_SWEEP_ERRORS = {
    JobStatus.running: RUNNING_ERROR,
    JobStatus.awaiting_upload: AWAITING_ERROR,
    JobStatus.queued: QUEUED_ERROR,
}


def require_push_auth(request: Request, authorization: str | None = Header(None)) -> None:
    settings = request.app.state.settings
    try:
        verify_push_token(authorization, settings.push_auth_audience, settings.push_auth_emails)
    except PermissionError:
        raise HTTPException(401, detail="unauthorized") from None


@router.post("/dlq", status_code=204, dependencies=[Depends(require_push_auth)])
async def dlq(request: Request) -> Response:
    # Always ack: a dead-lettered message has nothing left to retry.
    try:
        body = await request.json()
    except ValueError:
        return Response(status_code=204)
    object_id = push_object_id(body)
    parsed = parse_upload_path(object_id) if object_id else None
    if parsed is None:
        return Response(status_code=204)
    st = request.app.state
    job = st.jobs.get(parsed[0])
    if job is not None and job.status not in (JobStatus.done, JobStatus.failed):
        st.jobs.update(job.id, status=JobStatus.failed, error=DLQ_ERROR, finished_at=st.now())
    return Response(status_code=204)


@router.post("/sweep", dependencies=[Depends(require_push_auth)])
def sweep(request: Request) -> dict:
    st = request.app.state
    now = st.now()
    stale = st.jobs.find_stale(
        RUNNING_TIMEOUT, AWAITING_UPLOAD_TIMEOUT, now, queued_older_than=QUEUED_TIMEOUT
    )
    for job in stale:
        error = _SWEEP_ERRORS[job.status]
        st.jobs.update(job.id, status=JobStatus.failed, error=error, finished_at=now)
    return {"expired": len(stale)}
