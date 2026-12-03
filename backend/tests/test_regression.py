import numpy as np
import SimpleITK as sitk
import torch

from atlas_seg.checkpoint import load_model
from atlas_seg.pipeline import segment


def _dice(a: np.ndarray, b: np.ndarray) -> float:
    denom = a.sum() + b.sum()
    return 1.0 if denom == 0 else 2.0 * np.logical_and(a, b).sum() / denom


def test_regression_im4(model_path, ref_repo):
    loaded = load_model(model_path, torch.device("cpu"))
    mask, _, _ = segment(
        ref_repo / "modelling" / "test_data" / "im4.nii.gz", loaded, torch.device("cpu")
    )
    pred = sitk.GetArrayFromImage(mask)
    ref = sitk.GetArrayFromImage(sitk.ReadImage(str(ref_repo / "pred" / "resmab" / "im4.nii.gz")))
    assert pred.shape == ref.shape
    d1, d2 = _dice(pred == 1, ref == 1), _dice(pred == 2, ref == 2)
    print(f"Dice liver={d1:.5f} tumor={d2:.5f}")
    assert d1 >= 0.999
    assert d2 >= 0.99
