"""Postprocessing: probabilitas -> label di ruang asli."""

import numpy as np
from scipy.ndimage import zoom


def _fit(arr: np.ndarray, shape: tuple[int, int, int]) -> np.ndarray:
    """Potong atau pad (edge) agar shape persis; jaga selisih pembulatan zoom."""
    out = arr[tuple(slice(0, min(a, s)) for a, s in zip(arr.shape, shape))]
    pad = [(0, s - o) for o, s in zip(out.shape, shape)]
    return np.pad(out, pad, mode="edge") if any(q for _, q in pad) else out


def resample_probs(prob: np.ndarray, target_shape: tuple[int, int, int]) -> np.ndarray:
    """Resample probabilitas per kelas (linear) ke target_shape; float32 (C, *target_shape)."""
    factors = np.array(target_shape) / np.array(prob.shape[1:])
    chans = [
        _fit(zoom(prob[k], factors, order=1, mode="nearest"), target_shape)
        for k in range(prob.shape[0])
    ]
    return np.stack(chans).astype(np.float32, copy=False)


def labels_from_probs(resampled: np.ndarray) -> np.ndarray:
    """Argmax per voxel; uint8 (0 bg, 1 liver, 2 tumor)."""
    return np.argmax(resampled, axis=0).astype(np.uint8)


def uncertainty_from_probs(resampled: np.ndarray) -> np.ndarray:
    """Normalized entropy H = -sum(p ln p) / ln C, as uint8 round(H * 100) in 0..100.

    p is clipped to >= 1e-8 and renormalised to sum 1 across channels first, because
    order-1 resampling does not keep the channel sum at exactly 1.
    """
    p = np.clip(resampled, 1e-8, None).astype(np.float32, copy=False)
    p /= p.sum(axis=0, keepdims=True)
    h = -(p * np.log(p)).sum(axis=0) / np.log(p.shape[0])
    return np.clip(np.rint(h * 100), 0, 100).astype(np.uint8)


def probs_to_labels(prob: np.ndarray, target_shape: tuple[int, int, int]) -> np.ndarray:
    """Resample probabilitas (linear) ke target_shape lalu argmax; uint8 (0 bg, 1 liver, 2 tumor)."""
    return labels_from_probs(resample_probs(prob, target_shape))


def paste(
    labels: np.ndarray, bbox: tuple[slice, slice, slice], full_shape: tuple[int, int, int]
) -> np.ndarray:
    """Tempel label hasil crop kembali ke volume berukuran asli."""
    full = np.zeros(full_shape, np.uint8)
    full[bbox] = labels
    return full
