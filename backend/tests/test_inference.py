import numpy as np
import torch
from torch import nn

from atlas_seg.inference import gaussian_map, sliding_window, window_starts
from atlas_seg.postprocess import paste, probs_to_labels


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
