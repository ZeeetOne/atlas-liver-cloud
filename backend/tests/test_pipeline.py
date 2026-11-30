import numpy as np
import pytest
import SimpleITK as sitk
import torch
from torch import nn

from atlas_seg.checkpoint import LoadedModel
from atlas_seg.errors import InvalidInputError
from atlas_seg.pipeline import compute_summary, segment


def test_compute_summary():
    labels = np.zeros((10, 10, 20), np.uint8)
    labels.reshape(-1)[:1000] = 1
    labels.reshape(-1)[1000:1250] = 2
    s = compute_summary(labels, np.array([2.0, 1.0, 1.0]))
    assert s.liver_ml == pytest.approx(2.0)
    assert s.tumor_ml == pytest.approx(0.5)
    assert s.tumor_burden_pct == pytest.approx(20.0)
    assert s.to_dict()["shape"] == [10, 10, 20]
    assert s.to_dict()["spacing"] == [2.0, 1.0, 1.0]


def test_compute_summary_all_zero():
    s = compute_summary(np.zeros((4, 4, 4), np.uint8), np.ones(3))
    assert s.tumor_burden_pct == 0.0
    assert s.liver_ml == 0.0


def _write(tmp_path, arr, name="in.nii.gz"):
    img = sitk.GetImageFromArray(arr)
    img.SetSpacing((1.5, 1.2, 3.0))
    img.SetOrigin((10.0, -5.0, 7.0))
    img.SetDirection((0, 1, 0, 1, 0, 0, 0, 0, -1))
    path = tmp_path / name
    sitk.WriteImage(img, str(path))
    return path, img


def _dummy() -> LoadedModel:
    return LoadedModel(model=nn.Conv3d(1, 3, 1), patch=(16, 32, 32), epoch=None, arch="dummy")


def test_segment_empty_volume_raises(tmp_path):
    path, _ = _write(tmp_path, np.zeros((8, 8, 8), np.int16))
    with pytest.raises(InvalidInputError):
        segment(path, _dummy(), torch.device("cpu"))


def test_segment_copies_geometry_and_reports_stages(tmp_path):
    rng = np.random.default_rng(0)
    arr = rng.uniform(1, 100, (12, 30, 40)).astype(np.float32)
    path, _ = _write(tmp_path, arr)
    img = sitk.ReadImage(str(path))  # geometri setelah round-trip float32 NIfTI
    stages: list[str] = []
    progress: list[float] = []
    mask, summary = segment(
        path, _dummy(), torch.device("cpu"), on_stage=stages.append, on_progress=progress.append
    )
    assert stages == ["preprocessing", "inference", "postprocessing"]
    assert progress and progress[-1] == pytest.approx(1.0)
    assert mask.GetSize() == img.GetSize()
    assert mask.GetSpacing() == img.GetSpacing()
    assert mask.GetOrigin() == img.GetOrigin()
    assert mask.GetDirection() == img.GetDirection()
    assert mask.GetPixelID() == sitk.sitkUInt8
    assert summary.shape == [12, 30, 40]
    assert summary.spacing == pytest.approx([3.0, 1.2, 1.5], rel=1e-6)
