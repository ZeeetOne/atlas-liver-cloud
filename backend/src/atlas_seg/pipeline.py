"""Pipeline segmentasi end-to-end: NIfTI masuk, mask label + peta uncertainty + ringkasan keluar."""

from collections.abc import Callable
from dataclasses import asdict, dataclass, replace
from pathlib import Path
from typing import Literal

import numpy as np
import SimpleITK as sitk
import torch

from atlas_seg.checkpoint import LoadedModel
from atlas_seg.inference import count_windows, sliding_window
from atlas_seg.postprocess import (
    labels_from_probs,
    paste,
    resample_probs,
    uncertainty_from_probs,
)
from atlas_seg.preprocess import TARGET_SPACING, nonzero_bbox, read_nifti, resample_image, zscore

Stage = Literal["preprocessing", "inference", "postprocessing"]


@dataclass(frozen=True)
class Summary:
    liver_ml: float
    tumor_ml: float
    tumor_burden_pct: float
    shape: list[int]
    spacing: list[float]
    confidence: dict | None = None

    def to_dict(self) -> dict:
        return asdict(self)


def compute_summary(labels: np.ndarray, spacing_zyx: np.ndarray) -> Summary:
    """Volume (mL) = jumlah voxel x volume voxel (mm^3) / 1000."""
    voxel_ml = float(np.prod(spacing_zyx)) / 1000.0
    liver = float((labels == 1).sum()) * voxel_ml
    tumor = float((labels == 2).sum()) * voxel_ml
    total = liver + tumor
    burden = tumor / total * 100.0 if total > 0 else 0.0
    return Summary(
        liver_ml=liver,
        tumor_ml=tumor,
        tumor_burden_pct=burden,
        shape=[int(n) for n in labels.shape],
        spacing=[float(s) for s in spacing_zyx],
    )


def compute_confidence(
    labels_full: np.ndarray, maxprob_full: np.ndarray, unc_full: np.ndarray
) -> dict:
    """Mean max-probability per predicted class, and % of liver+tumor voxels with H > 0.5."""

    def mean_where(label: int) -> float | None:
        sel = labels_full == label
        return float(maxprob_full[sel].mean()) if sel.any() else None

    fg = labels_full > 0
    n_fg = int(fg.sum())
    uncertain = float((unc_full[fg] > 50).sum()) / n_fg * 100.0 if n_fg else 0.0
    return {"liver_mean": mean_where(1), "tumor_mean": mean_where(2), "uncertain_pct": uncertain}


def _to_image(arr: np.ndarray, reference: sitk.Image) -> sitk.Image:
    img = sitk.GetImageFromArray(arr)
    img.CopyInformation(reference)
    return img


def segment(
    image_path: Path,
    loaded: LoadedModel,
    device: torch.device,
    on_stage: Callable[[Stage], None] | None = None,
    on_progress: Callable[[float], None] | None = None,
    on_info: Callable[[dict], None] | None = None,
) -> tuple[sitk.Image, sitk.Image, Summary]:
    """Segmentasi liver (1) + tumor (2) + peta uncertainty (uint8 0-100); geometri = input.

    ``on_info`` dipanggil sekali sebelum inference dengan fakta pipeline (shape/spacing z,y,x).
    """

    def stage(name: Stage) -> None:
        if on_stage is not None:
            on_stage(name)

    stage("preprocessing")
    image, array, spacing = read_nifti(image_path)
    bbox = nonzero_bbox(array)
    cropped = array[bbox]
    volume = zscore(resample_image(cropped, spacing, TARGET_SPACING))
    if on_info is not None:
        on_info(
            {
                "input_shape": [int(n) for n in array.shape],
                "input_spacing": [float(s) for s in spacing],
                "crop_shape": [int(n) for n in cropped.shape],
                "resampled_shape": [int(n) for n in volume.shape],
                "target_spacing": [float(s) for s in TARGET_SPACING],
                "patch": [int(p) for p in loaded.patch],
                "n_windows": count_windows(volume.shape, loaded.patch),
            }
        )

    stage("inference")
    prob = sliding_window(loaded.model, volume, loaded.patch, device, on_progress=on_progress)

    stage("postprocessing")
    resampled = resample_probs(prob, cropped.shape)
    del prob
    labels = paste(labels_from_probs(resampled), bbox, array.shape)
    unc = paste(uncertainty_from_probs(resampled), bbox, array.shape)
    maxprob = np.zeros(array.shape, np.float32)
    maxprob[bbox] = resampled.max(axis=0)
    del resampled
    summary = replace(
        compute_summary(labels, spacing), confidence=compute_confidence(labels, maxprob, unc)
    )
    return _to_image(labels, image), _to_image(unc, image), summary
