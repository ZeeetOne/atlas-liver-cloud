"""Run one segmentation job: claim, download, segment, upload, record."""

import logging
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

import SimpleITK as sitk
import torch

from atlas_cloud.jobs import JobStatus, JobStore
from atlas_cloud.paths import result_path
from atlas_cloud.storage import BlobStore
from atlas_seg.checkpoint import LoadedModel
from atlas_seg.errors import InvalidInputError
from atlas_seg.pipeline import segment

log = logging.getLogger("atlas_worker")

INTERNAL_ERROR = "Terjadi kesalahan internal"
BAD_SIZE_ERROR = "Ukuran file tidak sesuai"
PROGRESS_STEP = 0.1


def _utcnow() -> datetime:
    return datetime.now(UTC)


def run_job(
    job_id: str,
    ext: str,
    jobs: JobStore,
    blobs: BlobStore,
    loaded: LoadedModel,
    device: torch.device,
    workdir: Path,
    *,
    max_upload_bytes: int,
    now: Callable[[], datetime] = _utcnow,
) -> None:
    """Process one job.

    A failing claim (e.g. transient Firestore error) propagates, so the push handler
    returns 5xx and Pub/Sub retries; nothing has run yet, so a retry is safe.
    After a successful claim this never raises; failures are recorded on the job.
    """
    if jobs.try_claim(job_id) is None:
        log.info("job_id=%s duplicate or unknown job, skipping", job_id)
        return

    try:
        _process(job_id, ext, jobs, blobs, loaded, device, Path(workdir), max_upload_bytes, now)
    except InvalidInputError as e:
        log.warning("job_id=%s invalid input: %s", job_id, e)
        _fail(jobs, job_id, str(e), now)
    except Exception:
        log.exception("job_id=%s unexpected error", job_id)
        _fail(jobs, job_id, INTERNAL_ERROR, now)


def _fail(jobs: JobStore, job_id: str, error: str, now: Callable[[], datetime]) -> None:
    try:
        jobs.update(job_id, status=JobStatus.failed, error=error, finished_at=now())
    except Exception:
        log.exception("job_id=%s could not record failure", job_id)


def _process(
    job_id: str,
    ext: str,
    jobs: JobStore,
    blobs: BlobStore,
    loaded: LoadedModel,
    device: torch.device,
    workdir: Path,
    max_upload_bytes: int,
    now: Callable[[], datetime],
) -> None:
    input_path = f"uploads/{job_id}/input{ext}"
    size = blobs.size(input_path)
    if size is None or size > max_upload_bytes:
        raise InvalidInputError(BAD_SIZE_ERROR)

    jobs.update(job_id, stage="downloading")
    local_in = workdir / f"input{ext}"
    blobs.download(input_path, local_in)

    last_written = 0.0

    def on_stage(stage: str) -> None:
        nonlocal last_written
        log.info("job_id=%s stage=%s", job_id, stage)
        fields: dict = {"stage": stage}
        if stage == "postprocessing" and last_written < 1.0:
            fields["progress"] = last_written = 1.0
        jobs.update(job_id, **fields)

    def on_progress(p: float) -> None:
        nonlocal last_written
        if p > last_written and (p >= 1.0 or p - last_written >= PROGRESS_STEP):
            last_written = p
            jobs.update(job_id, progress=p)

    mask, summary = segment(local_in, loaded, device, on_stage=on_stage, on_progress=on_progress)

    jobs.update(job_id, stage="uploading")
    local_mask = workdir / "mask.nii.gz"
    sitk.WriteImage(mask, str(local_mask))
    out_path = result_path(job_id)
    blobs.upload(local_mask, out_path, "application/gzip")

    jobs.update(
        job_id,
        status=JobStatus.done,
        stage=None,
        progress=1.0,
        summary=summary.to_dict(),
        mask_path=out_path,
        model_epoch=loaded.epoch,
        finished_at=now(),
    )
    log.info("job_id=%s done", job_id)
