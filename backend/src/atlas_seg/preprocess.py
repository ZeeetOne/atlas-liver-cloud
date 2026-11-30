"""Preprocessing MRI: baca NIfTI, crop voxel non-zero, resample, z-score.

Urutan dan parameter harus identik dengan saat training.
"""

from pathlib import Path

import numpy as np
import SimpleITK as sitk
from scipy.ndimage import zoom

from atlas_seg.errors import InvalidInputError

# Spacing target (z, y, x) dalam mm, dari nnUNetPlans 3d_fullres.
TARGET_SPACING = np.array([3.0, 1.0416667, 1.0416667])

# Batas ukuran volume (jumlah voxel) agar worker tidak kehabisan memori/waktu.
MAX_INPUT_VOXELS = 64_000_000
MAX_RESAMPLED_VOXELS = 20_000_000
TOO_LARGE_MESSAGE = "Volume terlalu besar untuk diproses."


def read_nifti(path: Path) -> tuple[sitk.Image, np.ndarray, np.ndarray]:
    """Baca NIfTI 3D; kembalikan (image, array float32 (z,y,x), spacing (z,y,x))."""
    try:
        reader = sitk.ImageFileReader()
        reader.SetFileName(str(path))
        reader.ReadImageInformation()
        n_voxels = int(np.prod([int(n) for n in reader.GetSize()], dtype=np.float64))
        if n_voxels > MAX_INPUT_VOXELS:
            raise InvalidInputError(TOO_LARGE_MESSAGE)
        image = sitk.ReadImage(str(path))
    except RuntimeError as exc:
        raise InvalidInputError("File tidak dapat dibaca sebagai NIfTI.") from exc
    if image.GetDimension() != 3:
        raise InvalidInputError("Volume harus 3D (bukan 2D/4D).")
    if image.GetNumberOfComponentsPerPixel() != 1:
        raise InvalidInputError("Volume harus satu channel (bukan multi-komponen).")
    array = sitk.GetArrayFromImage(image).astype(np.float32)
    if not np.isfinite(array).all():
        raise InvalidInputError("Volume mengandung nilai NaN/inf.")
    spacing = np.array(image.GetSpacing()[::-1])  # SimpleITK (x,y,z) -> (z,y,x)
    return image, array, spacing


def nonzero_bbox(arr: np.ndarray) -> tuple[slice, slice, slice]:
    """Bounding box (slice eksklusif di ujung) dari semua voxel non-zero."""
    coords = np.argwhere(arr != 0)
    if coords.size == 0:
        raise InvalidInputError("Volume kosong: tidak ada voxel non-zero.")
    mins = coords.min(axis=0)
    maxs = coords.max(axis=0) + 1
    z, y, x = (slice(int(a), int(b)) for a, b in zip(mins, maxs))
    return z, y, x


def resample_image(arr: np.ndarray, old_spacing: np.ndarray, new_spacing: np.ndarray) -> np.ndarray:
    """Resample citra intensitas (cubic spline) ke spacing baru; hasil float32."""
    new_shape = np.round(np.array(arr.shape) * old_spacing / new_spacing).astype(int)
    if float(np.prod(new_shape, dtype=np.float64)) > MAX_RESAMPLED_VOXELS:
        raise InvalidInputError(TOO_LARGE_MESSAGE)
    factors = new_shape / np.array(arr.shape)
    out = zoom(arr.astype(np.float32), factors, order=3, mode="nearest")
    return out.astype(np.float32)


def zscore(arr: np.ndarray) -> np.ndarray:
    """Normalisasi per volume: rata-rata 0, std 1."""
    return ((arr - arr.mean()) / (arr.std() + 1e-8)).astype(np.float32)
