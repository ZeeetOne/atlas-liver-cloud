import numpy as np
import torch
from scipy.ndimage import zoom
from torch import nn

from atlas_seg.inference import gaussian_map, sliding_window, window_starts
from atlas_seg.postprocess import (
    _fit,
    labels_from_probs,
    paste,
    probs_to_labels,
    resample_probs,
    uncertainty_from_probs,
)


def test_gaussian_map():
    g = gaussian_map((8, 16, 16))
    assert g.max() == 1.0
    assert g.min() >= 1e-3
    assert g[4, 8, 8] > g[0, 0, 0]


def test_window_starts():
    assert window_starts(100, 48, 24) == [0, 24, 48, 52]
    assert window_starts(40, 48, 24) == [0]


def test_sliding_window_small_volume_padded():
    torch.manual_seed(0)
    model = nn.Conv3d(1, 3, 1).eval()
    vol = np.random.default_rng(0).standard_normal((20, 50, 60)).astype(np.float32)
    calls: list[float] = []
    prob = sliding_window(model, vol, (48, 192, 224), torch.device("cpu"), on_progress=calls.append)
    assert prob.shape == (3, 20, 50, 60)
    np.testing.assert_allclose(prob.sum(axis=0), 1.0, atol=1e-5)
    assert calls[-1] == 1.0


def test_sliding_window_progress_per_patch():
    model = nn.Conv3d(1, 3, 1).eval()
    vol = np.zeros((16, 16, 40), np.float32)
    calls: list[float] = []
    sliding_window(model, vol, (16, 16, 16), torch.device("cpu"), on_progress=calls.append)
    # starts along x for dim 40, p 16, step 8: [0, 8, 16, 24]
    assert calls == [0.25, 0.5, 0.75, 1.0]


def test_probs_to_labels_and_paste():
    prob = np.zeros((3, 10, 10, 10), np.float32)
    prob[0] = 1
    prob[0, 2:6, 2:6, 2:6] = 0
    prob[2, 2:6, 2:6, 2:6] = 1
    labels = probs_to_labels(prob, (20, 20, 20))
    assert labels.dtype == np.uint8
    assert labels.shape == (20, 20, 20)
    assert labels[8, 8, 8] == 2
    assert labels[19, 19, 19] == 0
    bbox = (slice(1, 21), slice(2, 22), slice(3, 23))
    full = paste(labels, bbox, (30, 30, 30))
    assert full.shape == (30, 30, 30)
    assert full[9, 10, 11] == 2
    assert full[0, 0, 0] == 0
    assert (full[bbox] == labels).all()
    assert full.sum() == labels.sum()


def _old_probs_to_labels(prob: np.ndarray, target_shape: tuple[int, int, int]) -> np.ndarray:
    """Inline copy of the pre-split algorithm, to pin the label contract."""
    factors = np.array(target_shape) / np.array(prob.shape[1:])
    chans = [
        _fit(zoom(prob[k], factors, order=1, mode="nearest"), target_shape)
        for k in range(prob.shape[0])
    ]
    return np.argmax(np.stack(chans), axis=0).astype(np.uint8)


def _random_probs(shape: tuple[int, ...], seed: int = 0) -> np.ndarray:
    logits = np.random.default_rng(seed).standard_normal(shape).astype(np.float32)
    e = np.exp(logits)
    return (e / e.sum(axis=0, keepdims=True)).astype(np.float32)


def test_split_matches_probs_to_labels():
    prob = _random_probs((3, 7, 9, 11))
    target = (10, 12, 15)
    resampled = resample_probs(prob, target)
    assert resampled.shape == (3, *target)
    assert resampled.dtype == np.float32
    expected = _old_probs_to_labels(prob, target)
    np.testing.assert_array_equal(labels_from_probs(resampled), expected)
    np.testing.assert_array_equal(probs_to_labels(prob, target), expected)


def test_uncertainty_bounds():
    onehot = np.zeros((3, 4, 5, 6), np.float32)
    onehot[1] = 1
    unc = uncertainty_from_probs(onehot)
    assert unc.dtype == np.uint8
    assert unc.shape == (4, 5, 6)
    assert (unc == 0).all()
    uniform = np.full((3, 4, 5, 6), 1 / 3, np.float32)
    unc = uncertainty_from_probs(uniform)
    assert unc.dtype == np.uint8
    assert (unc == 100).all()


def test_uncertainty_renormalises():
    prob = _random_probs((3, 5, 6, 7), seed=1)
    np.testing.assert_array_equal(uncertainty_from_probs(prob * 0.9), uncertainty_from_probs(prob))
