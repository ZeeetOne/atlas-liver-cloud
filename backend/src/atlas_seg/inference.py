"""Inferensi sliding window dengan pembobotan Gaussian."""

from collections.abc import Callable
from itertools import product

import numpy as np
import torch
from torch import nn


def gaussian_map(patch: tuple[int, int, int], sigma_scale: float = 1 / 8) -> np.ndarray:
    """Bobot per voxel: tinggi di tengah patch, rendah di tepi; max 1, min 1e-3."""
    g = np.ones(patch, dtype=np.float32)
    for axis, p in enumerate(patch):
        centered = np.arange(p) - (p - 1) / 2
        shape = [1, 1, 1]
        shape[axis] = -1
        g = g * np.exp(-0.5 * (centered / (p * sigma_scale)) ** 2).reshape(shape)
    return np.clip(g / g.max(), 1e-3, None)


def window_starts(dim: int, p: int, step: int) -> list[int]:
    """Posisi awal window sepanjang satu sumbu; window terakhir menempel ke tepi."""
    if dim <= p:
        return [0]
    starts = list(range(0, dim - p + 1, step))
    if starts[-1] != dim - p:
        starts.append(dim - p)
    return starts


def window_axes(
    shape: tuple[int, ...], patch: tuple[int, int, int], overlap: float = 0.5
) -> list[list[int]]:
    """Window starts per axis for a (padded) volume shape, same step as ``sliding_window``."""
    step = [max(1, int(p * (1 - overlap))) for p in patch]
    return [window_starts(shape[i], patch[i], step[i]) for i in range(3)]


def count_windows(shape: tuple[int, ...], patch: tuple[int, int, int], overlap: float = 0.5) -> int:
    """Number of sliding-window positions for an unpadded volume shape."""
    padded = tuple(max(d, p) for d, p in zip(shape, patch))
    axes = window_axes(padded, patch, overlap)
    return len(axes[0]) * len(axes[1]) * len(axes[2])


@torch.no_grad()
def sliding_window(
    model: nn.Module,
    vol: np.ndarray,
    patch: tuple[int, int, int],
    device: torch.device,
    overlap: float = 0.5,
    n_classes: int = 3,
    on_progress: Callable[[float], None] | None = None,
) -> np.ndarray:
    """Probabilitas softmax (n_classes, *vol.shape); volume kecil di-pad 0 sampai seukuran patch."""
    orig = vol.shape
    pad = [max(0, p - d) for p, d in zip(patch, orig)]
    padded = np.pad(vol, [(0, q) for q in pad], mode="constant")
    weight = gaussian_map(patch)
    acc = np.zeros((n_classes, *padded.shape), np.float32)
    wsum = np.zeros(padded.shape, np.float32)
    use_amp = device.type == "cuda"

    axes = window_axes(padded.shape, patch, overlap)
    total = len(axes[0]) * len(axes[1]) * len(axes[2])
    for done, (z, y, x) in enumerate(product(*axes), start=1):
        sl = (slice(z, z + patch[0]), slice(y, y + patch[1]), slice(x, x + patch[2]))
        xin = torch.from_numpy(np.ascontiguousarray(padded[sl]))[None, None].to(device)
        with torch.autocast(device_type=device.type, dtype=torch.float16, enabled=use_amp):
            logits = model(xin)
        prob = torch.softmax(logits.float(), dim=1)[0].cpu().numpy()
        acc[(slice(None), *sl)] += prob * weight
        wsum[sl] += weight
        if on_progress is not None:
            on_progress(done / total)

    prob = acc / wsum
    return prob[:, : orig[0], : orig[1], : orig[2]]
