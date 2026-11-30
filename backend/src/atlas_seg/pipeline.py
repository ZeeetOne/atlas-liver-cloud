"""Pipeline segmentasi end-to-end: NIfTI masuk, mask label + ringkasan keluar."""

from collections.abc import Callable
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal

import numpy as np
import SimpleITK as sitk
import torch

from atlas_seg.checkpoint import LoadedModel
from atlas_seg.inference import sliding_window
from atlas_seg.postprocess import paste, probs_to_labels
from atlas_seg.preprocess import TARGET_SPACING, nonzero_bbox, read_nifti, resample_image, zscore

Stage = Literal["preprocessing", "inference", "postprocessing"]


@dataclass(frozen=True)
class Summary:
    liver_ml: float
    tumor_ml: float
    tumor_burden_pct: float
    shape: list[int]
    spacing: list[float]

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


def segment(
    image_path: Path,
    loaded: LoadedModel,
    device: torch.device,
    on_stage: Callable[[Stage], None] | None = None,
    on_progress: Callable[[float], None] | None = None,
) -> tuple[sitk.Image, Summary]:
    """Segmentasi liver (1) + tumor (2); mask memakai geometri input."""

    def stage(name: Stage) -> None:
        if on_stage is not None:
            on_stage(name)

    stage("preprocessing")
    image, array, spacing = read_nifti(image_path)
    bbox = nonzero_bbox(array)
    cropped = array[bbox]
    volume = zscore(resample_image(cropped, spacing, TARGET_SPACING))

    stage("inference")
    prob = sliding_window(loaded.model, volume, loaded.patch, device, on_progress=on_progress)

    stage("postprocessing")
    labels = probs_to_labels(prob, cropped.shape)
    full = paste(labels, bbox, array.shape)
    mask = sitk.GetImageFromArray(full.astype(np.uint8))
    mask.CopyInformation(image)
    return mask, compute_summary(full, spacing)
