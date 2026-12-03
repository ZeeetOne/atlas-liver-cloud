import numpy as np
import pytest
import SimpleITK as sitk

from atlas_seg import preprocess
from atlas_seg.errors import InvalidInputError
from atlas_seg.preprocess import nonzero_bbox, read_nifti, resample_image, zscore


def test_read_nifti_reverses_spacing(tmp_path):
    img = sitk.GetImageFromArray(np.ones((4, 5, 6), np.int16))  # (z, y, x)
    img.SetSpacing((0.8, 0.9, 2.5))
    path = tmp_path / "a.nii.gz"
    sitk.WriteImage(img, str(path))
    _, arr, spacing = read_nifti(path)
    assert spacing.tolist() == pytest.approx([2.5, 0.9, 0.8])
    assert arr.shape == (4, 5, 6)
    assert arr.dtype == np.float32


def test_read_nifti_rejects_2d(tmp_path):
    path = tmp_path / "b.nii.gz"
    sitk.WriteImage(sitk.GetImageFromArray(np.ones((5, 6), np.int16)), str(path))
    with pytest.raises(InvalidInputError):
        read_nifti(path)


def test_read_nifti_rejects_garbage(tmp_path):
    path = tmp_path / "c.nii.gz"
    path.write_bytes(np.random.default_rng(0).bytes(256))
    with pytest.raises(InvalidInputError):
        read_nifti(path)


def test_error_messages_are_english(tmp_path):
    from atlas_seg.preprocess import TOO_LARGE_MESSAGE

    assert TOO_LARGE_MESSAGE == "Volume is too large to process."
    path = tmp_path / "c.nii.gz"
    path.write_bytes(np.random.default_rng(0).bytes(256))
    with pytest.raises(InvalidInputError, match=r"^File could not be read as NIfTI\.$"):
        read_nifti(path)


def test_nonzero_bbox():
    arr = np.zeros((10, 10, 10), np.float32)
    arr[2:5, 3:7, 1:4] = 1
    assert nonzero_bbox(arr) == (slice(2, 5), slice(3, 7), slice(1, 4))


def test_nonzero_bbox_empty_raises():
    with pytest.raises(InvalidInputError, match="Volume is empty"):
        nonzero_bbox(np.zeros((4, 4, 4), np.float32))


def test_resample_shape():
    arr = np.random.default_rng(0).random((10, 100, 100)).astype(np.float32)
    out = resample_image(
        arr, np.array([3.0, 0.78125, 0.78125]), np.array([3.0, 1.0416667, 1.0416667])
    )
    assert out.shape == (10, 75, 75)
    assert out.dtype == np.float32


def test_zscore():
    arr = np.random.default_rng(0).random((8, 8, 8)).astype(np.float32) * 100 + 5
    out = zscore(arr)
    assert out.mean() == pytest.approx(0, abs=1e-4)
    assert out.std() == pytest.approx(1, abs=1e-4)


def test_read_nifti_rejects_multicomponent(tmp_path):
    img = sitk.Compose([sitk.GetImageFromArray(np.ones((4, 5, 6), np.float32))] * 3)
    path = tmp_path / "rgb.nii.gz"
    sitk.WriteImage(img, str(path))
    with pytest.raises(InvalidInputError):
        read_nifti(path)


@pytest.mark.parametrize("bad", [np.nan, np.inf])
def test_read_nifti_rejects_nonfinite(tmp_path, bad):
    arr = np.ones((4, 5, 6), np.float32)
    arr[1, 2, 3] = bad
    path = (
        tmp_path / "nan.mha"
    )  # reader NIfTI ITK mengganti NaN/inf dengan 0; .mha mempertahankannya
    sitk.WriteImage(sitk.GetImageFromArray(arr), str(path))
    with pytest.raises(InvalidInputError):
        read_nifti(path)


def test_read_nifti_rejects_too_many_voxels(tmp_path, monkeypatch):
    path = tmp_path / "big.nii.gz"
    sitk.WriteImage(sitk.GetImageFromArray(np.ones((4, 5, 6), np.int16)), str(path))
    monkeypatch.setattr(preprocess, "MAX_INPUT_VOXELS", 119)
    with pytest.raises(InvalidInputError, match="too large"):
        read_nifti(path)
    monkeypatch.setattr(preprocess, "MAX_INPUT_VOXELS", 120)
    assert read_nifti(path)[1].shape == (4, 5, 6)


def test_resample_rejects_too_large_target(monkeypatch):
    arr = np.ones((4, 5, 6), np.float32)
    old, new = np.array([3.0, 1.0, 1.0]), np.array([1.0, 1.0, 1.0])  # -> (12, 5, 6) = 360
    monkeypatch.setattr(preprocess, "MAX_RESAMPLED_VOXELS", 359)
    with pytest.raises(InvalidInputError, match="too large"):
        resample_image(arr, old, new)
    monkeypatch.setattr(preprocess, "MAX_RESAMPLED_VOXELS", 360)
    assert resample_image(arr, old, new).shape == (12, 5, 6)
