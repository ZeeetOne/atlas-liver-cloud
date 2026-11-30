import pytest
import torch

from atlas_seg.checkpoint import detect_arch, load_model
from atlas_seg.errors import UnsupportedCheckpointError
from atlas_seg.model import ResSEMABUNet3D

CPU = torch.device("cpu")


def test_resmab_forward_shape():
    model = ResSEMABUNet3D(in_channels=1, num_classes=3).eval()
    with torch.no_grad():
        out = model(torch.zeros(1, 1, 48, 192, 224))
    assert out.shape == (1, 3, 48, 192, 224)


def test_detect_arch():
    t = torch.zeros(1)
    assert detect_arch({"enc.0.x": t}) == "resmab"
    assert detect_arch({"final_mab.x": t}) == "resmab"
    assert detect_arch({"encoder.0.x": t}) == "unet"


def test_detect_arch_unknown():
    with pytest.raises(UnsupportedCheckpointError):
        detect_arch({"foo.bar": torch.zeros(1)})


def test_load_best_checkpoint_strict(model_path):
    loaded = load_model(model_path, CPU)
    assert loaded.arch == "resmab"
    assert loaded.patch == (48, 192, 224)
    assert isinstance(loaded.epoch, int)
    assert not loaded.model.training


def test_unet_checkpoint_rejected(tmp_path):
    path = tmp_path / "unet.pt"
    torch.save({"model": {"encoder.0.weight": torch.zeros(1)}, "patch": [48, 192, 224]}, path)
    with pytest.raises(UnsupportedCheckpointError):
        load_model(path, CPU)
