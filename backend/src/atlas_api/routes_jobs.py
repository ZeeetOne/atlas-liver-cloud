"""Public job endpoints, all under /api."""

import re
import uuid
from datetime import timedelta

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from atlas_cloud.jobs import Job, JobStatus
from atlas_cloud.paths import (
    mask_download_name,
    normalize_ext,
    uncertainty_download_name,
    upload_path,
)

router = APIRouter(prefix="/api")

PUT_EXPIRES = timedelta(minutes=15)
GET_EXPIRES = timedelta(hours=1)
UPLOAD_CONTENT_TYPE = "application/octet-stream"
STATUS_CACHE_CONTROL = "public, max-age=30"
_JOB_ID_RE = re.compile(r"[0-9a-f]{32}")  # uuid4().hex


class CreateJobRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    size_bytes: int = Field(gt=0)


def _client_ip(request: Request) -> str:
    # Cloud Run appends the real client IP last; earlier entries are client-controlled.
    xff = request.headers.get("x-forwarded-for")
    if xff:
        last = xff.split(",")[-1].strip()
        if last:
            return last
    return request.client.host if request.client else "unknown"


def _check_job_id(job_id: str) -> None:
    if not _JOB_ID_RE.fullmatch(job_id):
        raise HTTPException(404, detail="not_found")


def _is_paused(request: Request) -> bool:
    st = request.app.state
    return st.paused_cache.get(st.jobs.is_paused)


@router.get("/healthz")
def healthz() -> dict:
    return {"ok": True}


@router.get("/status")
def status(request: Request, response: Response) -> dict:
    response.headers["Cache-Control"] = STATUS_CACHE_CONTROL
    return {"paused": _is_paused(request)}


@router.post("/jobs", status_code=201)
def create_job(body: CreateJobRequest, request: Request) -> dict:
    st = request.app.state
    settings, jobs, blobs = st.settings, st.jobs, st.blobs

    if _is_paused(request):
        raise HTTPException(503, detail="service_paused")
    ext = normalize_ext(body.filename)
    if ext is None:
        raise HTTPException(400, detail="invalid_extension")
    if body.size_bytes > settings.max_upload_bytes:
        raise HTTPException(413, detail="file_too_large")
    if not st.limiter.allow(_client_ip(request)):
        raise HTTPException(429, detail="rate_limited")
    if jobs.count_active() >= settings.max_active_jobs:
        raise HTTPException(503, detail="busy")
    now = st.now()
    if not jobs.reserve_daily_slot(now.strftime("%Y-%m-%d"), settings.daily_job_quota):
        raise HTTPException(429, detail="daily_quota_reached")

    job_id = uuid.uuid4().hex
    put_headers = {"x-goog-content-length-range": f"0,{settings.max_upload_bytes}"}
    input_path = upload_path(job_id, ext)
    jobs.create(
        Job(
            id=job_id,
            status=JobStatus.awaiting_upload,
            filename=body.filename,
            size_bytes=body.size_bytes,
            input_path=input_path,
            created_at=now,
            expire_at=now + timedelta(days=settings.job_ttl_days),
        )
    )
    return {
        "job_id": job_id,
        "upload_url": blobs.signed_put_url(
            input_path, UPLOAD_CONTENT_TYPE, PUT_EXPIRES, headers=dict(put_headers)
        ),
        "upload_method": "PUT",
        "upload_headers": {"Content-Type": UPLOAD_CONTENT_TYPE, **put_headers},
        "expires_in": int(PUT_EXPIRES.total_seconds()),
    }


@router.post("/jobs/{job_id}/uploaded")
def job_uploaded(job_id: str, request: Request) -> dict:
    _check_job_id(job_id)
    st = request.app.state
    job = st.jobs.get(job_id)
    if job is None:
        raise HTTPException(404, detail="not_found")
    size = st.blobs.size(job.input_path)
    if size is None:
        raise HTTPException(409, detail="upload_missing")
    if size > st.settings.max_upload_bytes or size != job.size_bytes:
        st.blobs.delete(job.input_path)
        st.jobs.update(job_id, status=JobStatus.failed, error="Uploaded file size does not match")
        if size > st.settings.max_upload_bytes:
            raise HTTPException(413, detail="file_too_large")
        raise HTTPException(400, detail="size_mismatch")
    if job.status == JobStatus.awaiting_upload:
        st.jobs.mark_queued(job_id)
    current = st.jobs.get(job_id)
    return {"status": current.status.value if current else JobStatus.queued.value}


@router.get("/jobs/{job_id}")
def get_job(job_id: str, request: Request) -> dict:
    _check_job_id(job_id)
    st = request.app.state
    job = st.jobs.get(job_id)
    if job is None:
        raise HTTPException(404, detail="not_found")
    body = {
        "job_id": job.id,
        "status": job.status.value,
        "stage": job.stage,
        "progress": job.progress,
        "filename": job.filename,
        "summary": job.summary,
        "error": job.error,
        "created_at": job.created_at.isoformat(),
        "finished_at": job.finished_at.isoformat() if job.finished_at else None,
        "started_at": job.started_at.isoformat() if job.started_at else None,
        "stage_started_at": job.stage_started_at.isoformat() if job.stage_started_at else None,
        "stage_starts": (
            {k: v.isoformat() for k, v in job.stage_starts.items()} if job.stage_starts else None
        ),
        "timings": job.timings,
        "pipeline_info": job.pipeline_info,
        "model_epoch": job.model_epoch,
    }
    if job.status == JobStatus.done:
        body["input_url"] = st.blobs.signed_get_url(job.input_path, GET_EXPIRES)
        if job.mask_path:
            body["mask_url"] = st.blobs.signed_get_url(
                job.mask_path, GET_EXPIRES, download_name=mask_download_name(job.filename)
            )
        if job.uncertainty_path:
            body["uncertainty_url"] = st.blobs.signed_get_url(
                job.uncertainty_path,
                GET_EXPIRES,
                download_name=uncertainty_download_name(job.filename),
            )
    return body
