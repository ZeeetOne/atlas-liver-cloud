"""Postprocessing: probabilitas -> label di ruang asli."""

import numpy as np
from scipy.ndimage import zoom


def _fit(arr: np.ndarray, shape: tuple[int, int, int]) -> np.ndarray:
    """Potong atau pad (edge) agar shape persis; jaga selisih pembulatan zoom."""
    out = arr[tuple(slice(0, min(a, s)) for a, s in zip(arr.shape, shape))]
    pad = [(0, s - o) for o, s in zip(out.shape, shape)]
    return np.pad(out, pad, mode="edge") if any(q for _, q in pad) else out


def probs_to_labels(prob: np.ndarray, target_shape: tuple[int, int, int]) -> np.ndarray:
    """Resample probabilitas (linear) ke target_shape lalu argmax; uint8 (0 bg, 1 liver, 2 tumor)."""
    factors = np.array(target_shape) / np.array(prob.shape[1:])
    chans = [
        _fit(zoom(prob[k], factors, order=1, mode="nearest"), target_shape)
        for k in range(prob.shape[0])
    ]
    return np.argmax(np.stack(chans), axis=0).astype(np.uint8)


def paste(
    labels: np.ndarray, bbox: tuple[slice, slice, slice], full_shape: tuple[int, int, int]
) -> np.ndarray:
    """Tempel label hasil crop kembali ke volume berukuran asli."""
    full = np.zeros(full_shape, np.uint8)
    full[bbox] = labels
    return full
