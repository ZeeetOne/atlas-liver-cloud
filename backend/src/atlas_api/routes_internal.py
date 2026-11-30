"""Internal endpoints called by Pub/Sub (DLQ push) and Cloud Scheduler (sweep)."""

from datetime import timedelta

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response

from atlas_cloud.auth import verify_push_token
from atlas_cloud.jobs import JobStatus
from atlas_cloud.paths import parse_upload_path

router = APIRouter(prefix="/internal")

RUNNING_TIMEOUT = timedelta(minutes=20)
AWAITING_UPLOAD_TIMEOUT = timedelta(minutes=30)

DLQ_ERROR = "Gagal diproses setelah beberapa kali percobaan"
RUNNING_ERROR = "Proses melebihi batas waktu"
AWAITING_ERROR = "Upload tidak diselesaikan"


def require_push_auth(request: Request, authorization: str | None = Header(None)) -> None:
    settings = request.app.state.settings
    try:
        verify_push_token(authorization, settings.push_auth_audience, settings.push_auth_emails)
    except PermissionError:
        raise HTTPException(401, detail="unauthorized") from None


def _object_id(body: object) -> str | None:
    if not isinstance(body, dict):
        return None
    message = body.get("message")
    attributes = message.get("attributes") if isinstance(message, dict) else None
    object_id = attributes.get("objectId") if isinstance(attributes, dict) else None
    return object_id if isinstance(object_id, str) else None


@router.post("/dlq", status_code=204, dependencies=[Depends(require_push_auth)])
async def dlq(request: Request) -> Response:
    # Always ack: a dead-lettered message has nothing left to retry.
    try:
        body = await request.json()
    except ValueError:
        return Response(status_code=204)
    object_id = _object_id(body)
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
    stale = st.jobs.find_stale(RUNNING_TIMEOUT, AWAITING_UPLOAD_TIMEOUT, now)
    for job in stale:
        error = RUNNING_ERROR if job.status == JobStatus.running else AWAITING_ERROR
        st.jobs.update(job.id, status=JobStatus.failed, error=error, finished_at=now)
    return {"expired": len(stale)}
