"""FastAPI app for the inference worker (Pub/Sub push target)."""

import logging
import math
import os
import tempfile
from collections.abc import Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path

import torch
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response

from atlas_cloud.auth import verify_push_token
from atlas_cloud.deps import build_stores
from atlas_cloud.jobs import JobStore
from atlas_cloud.logging_setup import configure_logging
from atlas_cloud.model_fetch import fetch_model
from atlas_cloud.paths import parse_upload_path
from atlas_cloud.pubsub import push_attributes, push_object_id
from atlas_cloud.settings import Settings, get_settings
from atlas_cloud.storage import BlobStore
from atlas_seg.checkpoint import LoadedModel, load_model
from atlas_worker.runner import run_job

log = logging.getLogger("atlas_worker")


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _affinity_count() -> int:
    """CPUs the scheduler lets this process run on (may be the whole host)."""
    if hasattr(os, "sched_getaffinity"):
        return len(os.sched_getaffinity(0)) or 1
    return os.cpu_count() or 1


def _cgroup_cpu_limit(root: Path = Path("/sys/fs/cgroup")) -> int | None:
    """CPU quota from cgroup v2 `cpu.max` or v1 `cfs_quota_us`, rounded up; None if unlimited."""
    try:
        quota, period = (root / "cpu.max").read_text().split()[:2]
        if quota == "max":
            return None
        return max(1, math.ceil(int(quota) / int(period)))
    except (OSError, ValueError, ZeroDivisionError):
        pass
    try:
        quota = int((root / "cpu" / "cpu.cfs_quota_us").read_text())
        period = int((root / "cpu" / "cpu.cfs_period_us").read_text())
        if quota <= 0 or period <= 0:
            return None
        return max(1, math.ceil(quota / period))
    except (OSError, ValueError):
        return None


def torch_threads(configured: int) -> int:
    """Threads for torch: explicit setting, else min(affinity, cgroup quota).

    On Cloud Run, affinity reports host CPUs (e.g. 8 on a 4 vCPU service);
    oversubscribing torch threads makes CPU inference several times slower.
    """
    if configured > 0:
        return configured
    affinity = _affinity_count()
    limit = _cgroup_cpu_limit()
    return min(affinity, limit) if limit else affinity


def require_push_auth(request: Request, authorization: str | None = Header(None)) -> None:
    settings = request.app.state.settings
    try:
        verify_push_token(authorization, settings.push_auth_audience, settings.push_auth_emails)
    except PermissionError:
        raise HTTPException(401, detail="unauthorized") from None


def create_app(
    settings: Settings | None = None,
    jobs: JobStore | None = None,
    blobs: BlobStore | None = None,
    loaded: LoadedModel | None = None,
    device: torch.device | None = None,
    *,
    now: Callable[[], datetime] = _utcnow,
) -> FastAPI:
    configure_logging()
    settings = settings or get_settings()
    if jobs is None or blobs is None:
        built_jobs, built_blobs = build_stores(settings)
        jobs, blobs = jobs or built_jobs, blobs or built_blobs
    device = device or torch.device("cpu")

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if app.state.loaded is None:
            threads = torch_threads(settings.worker_threads)
            torch.set_num_threads(threads)
            path = fetch_model(
                settings.model_gcs_uri, cache_dir=Path(tempfile.gettempdir()) / "atlas-model"
            )
            app.state.loaded = load_model(path, device)
            log.info(
                "model loaded arch=%s epoch=%s threads=%d",
                app.state.loaded.arch,
                app.state.loaded.epoch,
                threads,
            )
        yield

    app = FastAPI(title="ATLAS Liver Cloud Worker", lifespan=lifespan)
    app.state.settings = settings
    app.state.jobs = jobs
    app.state.blobs = blobs
    app.state.loaded = loaded
    app.state.device = device
    app.state.now = now

    @app.get("/healthz")
    def healthz() -> dict:
        return {"status": "ok"}

    # Sync endpoint: FastAPI runs it in a threadpool, so /healthz stays responsive.
    @app.post("/pubsub/push", status_code=204, dependencies=[Depends(require_push_auth)])
    def push(body: dict, request: Request) -> Response:
        if push_attributes(body).get("eventType") != "OBJECT_FINALIZE":
            return Response(status_code=204)
        object_id = push_object_id(body)
        parsed = parse_upload_path(object_id) if object_id else None
        if parsed is None:
            return Response(status_code=204)
        job_id, ext = parsed
        st = request.app.state
        with tempfile.TemporaryDirectory() as tmp:
            run_job(
                job_id,
                ext,
                st.jobs,
                st.blobs,
                st.loaded,
                st.device,
                Path(tmp),
                max_upload_bytes=st.settings.max_upload_bytes,
                now=st.now,
            )
        return Response(status_code=204)

    return app
