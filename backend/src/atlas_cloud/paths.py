"""Object names in the bucket."""

import re
from typing import Literal

Ext = Literal[".nii", ".nii.gz"]

_UPLOAD_RE = re.compile(r"^uploads/([^/]+)/input(\.nii\.gz|\.nii)$")


def upload_path(job_id: str, ext: Ext) -> str:
    return f"uploads/{job_id}/input{ext}"


def result_path(job_id: str) -> str:
    return f"results/{job_id}/mask.nii.gz"


def parse_upload_path(object_name: str) -> tuple[str, str] | None:
    m = _UPLOAD_RE.match(object_name)
    return (m.group(1), m.group(2)) if m else None


def normalize_ext(filename: str) -> str | None:
    lower = filename.lower()
    for ext in (".nii.gz", ".nii"):
        if lower.endswith(ext) and len(lower) > len(ext):
            return ext
    return None
