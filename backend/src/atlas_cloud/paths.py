"""Object names in the bucket."""

import re
from typing import Literal

Ext = Literal[".nii", ".nii.gz"]

_UPLOAD_RE = re.compile(r"^uploads/([^/]+)/input(\.nii\.gz|\.nii)$")


def upload_path(job_id: str, ext: Ext) -> str:
    return f"uploads/{job_id}/input{ext}"


def result_path(job_id: str) -> str:
    return f"results/{job_id}/mask.nii.gz"


def uncertainty_path(job_id: str) -> str:
    return f"results/{job_id}/uncertainty.nii.gz"


def parse_upload_path(object_name: str) -> tuple[str, str] | None:
    m = _UPLOAD_RE.match(object_name)
    return (m.group(1), m.group(2)) if m else None


def normalize_ext(filename: str) -> str | None:
    lower = filename.lower()
    for ext in (".nii.gz", ".nii"):
        if lower.endswith(ext) and len(lower) > len(ext):
            return ext
    return None


MASK_SUFFIX = "_mask.nii.gz"
MASK_FALLBACK = "mask.nii.gz"
MASK_NAME_MAX = 100


def mask_download_name(filename: str) -> str:
    """Safe download filename for the mask: `<base>_mask.nii.gz`.

    Strips .nii/.nii.gz (case-insensitive), replaces anything outside
    [A-Za-z0-9._-] with `_`, caps total length at 100, falls back to `mask.nii.gz`.
    """
    base = re.sub(r"\.nii(\.gz)?$", "", filename, flags=re.IGNORECASE)
    base = re.sub(r"[^A-Za-z0-9._-]", "_", base)[: MASK_NAME_MAX - len(MASK_SUFFIX)]
    if not base.strip("._"):
        return MASK_FALLBACK
    return base + MASK_SUFFIX
