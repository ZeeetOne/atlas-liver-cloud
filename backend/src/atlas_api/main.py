"""FastAPI app factory for the public API."""

import time
from collections.abc import Callable
from datetime import UTC, datetime

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from atlas_api.ratelimit import RateLimiter
from atlas_api.routes_example import router as example_router
from atlas_api.routes_internal import router as internal_router
from atlas_api.routes_jobs import router as jobs_router
from atlas_api.ttlcache import PAUSED_CACHE_TTL, TtlValue
from atlas_cloud.deps import build_stores
from atlas_cloud.jobs import JobStore
from atlas_cloud.logging_setup import configure_logging
from atlas_cloud.settings import Settings, get_settings
from atlas_cloud.storage import BlobStore


def _utcnow() -> datetime:
    return datetime.now(UTC)


def create_app(
    settings: Settings | None = None,
    jobs: JobStore | None = None,
    blobs: BlobStore | None = None,
    *,
    now: Callable[[], datetime] = _utcnow,
    limiter: RateLimiter | None = None,
    monotonic: Callable[[], float] = time.monotonic,
) -> FastAPI:
    configure_logging()
    settings = settings or get_settings()
    if not settings.use_fakes and not settings.signing_sa_email:
        raise RuntimeError("SIGNING_SA_EMAIL must be set (or USE_FAKES=true) to start the API")
    if jobs is None or blobs is None:
        built_jobs, built_blobs = build_stores(settings)
        jobs, blobs = jobs or built_jobs, blobs or built_blobs

    app = FastAPI(title="ATLAS Liver Cloud API")
    app.state.settings = settings
    app.state.jobs = jobs
    app.state.blobs = blobs
    app.state.now = now
    app.state.limiter = limiter or RateLimiter()
    app.state.paused_cache = TtlValue(PAUSED_CACHE_TTL, monotonic)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )
    app.include_router(jobs_router)
    app.include_router(example_router)
    app.include_router(internal_router)
    return app
