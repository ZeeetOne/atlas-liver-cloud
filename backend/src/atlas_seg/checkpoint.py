"""Load checkpoint ``best.pt`` ke model yang siap inference."""

from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import torch
from torch import nn

from atlas_seg.errors import UnsupportedCheckpointError
from atlas_seg.model import ResSEMABUNet3D

Arch = Literal["resmab", "unet"]

DEFAULT_PATCH: tuple[int, int, int] = (48, 192, 224)


@dataclass(frozen=True)
class LoadedModel:
    model: nn.Module
    patch: tuple[int, int, int]
    epoch: int | None
    arch: str


def detect_arch(state_dict: Mapping[str, torch.Tensor]) -> Arch:
    """Deteksi arsitektur dari nama key ``state_dict``."""
    keys = list(state_dict)
    if any(k.startswith(("enc.", "final_mab")) for k in keys):
        return "resmab"
    if any(k.startswith("encoder.") for k in keys):
        return "unet"
    raise UnsupportedCheckpointError("Arsitektur checkpoint tidak dikenali.")


def load_model(path: Path, device: torch.device) -> LoadedModel:
    """Load checkpoint Res-SE-MAB secara strict; arsitektur lain ditolak."""
    ckpt = torch.load(path, map_location="cpu", weights_only=True)
    state_dict = ckpt.get("model") if isinstance(ckpt, dict) else None
    if not isinstance(state_dict, dict):
        raise UnsupportedCheckpointError("Format checkpoint tidak valid: key model tidak ada.")

    arch = detect_arch(state_dict)
    if arch != "resmab":
        raise UnsupportedCheckpointError(
            f"Arsitektur {arch} belum didukung; hanya Res-SE-MAB (resmab)."
        )

    model = ResSEMABUNet3D(in_channels=1, num_classes=3)
    model.load_state_dict(state_dict, strict=True)
    model.to(device).eval()

    patch_raw = ckpt.get("patch", DEFAULT_PATCH)
    patch = (int(patch_raw[0]), int(patch_raw[1]), int(patch_raw[2]))
    epoch = ckpt.get("epoch")
    return LoadedModel(
        model=model,
        patch=patch,
        epoch=int(epoch) if epoch is not None else None,
        arch=arch,
    )
