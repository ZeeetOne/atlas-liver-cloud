"""Res-SE-MAB 3D U-Net.

Nama atribut dan urutan modul HARUS identik dengan saat training agar ``state_dict``
cocok dengan ``load_state_dict(strict=True)``. Jangan ubah struktur modul.
"""

from collections.abc import Sequence

import torch
from torch import nn

_LEAKY_SLOPE = 0.01


class ResSeBlock3D(nn.Module):
    """Dua conv 3x3x3 + squeeze-and-excitation, dengan shortcut residual."""

    def __init__(
        self,
        in_channels: int,
        out_channels_mid: int,
        out_channels_final: int,
        reduction: int = 6,
    ) -> None:
        super().__init__()
        self.double_conv = nn.Sequential(
            nn.Conv3d(in_channels, out_channels_mid, kernel_size=3, padding=1),
            nn.InstanceNorm3d(out_channels_mid, affine=True),
            nn.LeakyReLU(_LEAKY_SLOPE, inplace=True),
            nn.Conv3d(out_channels_mid, out_channels_final, kernel_size=3, padding=1),
            nn.InstanceNorm3d(out_channels_final, affine=True),
            nn.LeakyReLU(_LEAKY_SLOPE, inplace=True),
        )

        hidden_channels = max(1, out_channels_final // reduction)
        self.global_pooling = nn.AdaptiveAvgPool3d(1)
        self.fc3d = nn.Sequential(
            nn.Conv3d(out_channels_final, hidden_channels, kernel_size=1, bias=True),
            nn.LeakyReLU(_LEAKY_SLOPE, inplace=True),
            nn.Conv3d(hidden_channels, out_channels_final, kernel_size=1, bias=True),
            nn.Sigmoid(),
        )

        self.shortcut: nn.Module
        if in_channels != out_channels_final:
            self.shortcut = nn.Sequential(
                nn.Conv3d(in_channels, out_channels_final, kernel_size=1, bias=False),
                nn.InstanceNorm3d(out_channels_final, affine=True),
                nn.LeakyReLU(_LEAKY_SLOPE, inplace=True),
            )
        else:
            self.shortcut = nn.Identity()

        self.final_act = nn.LeakyReLU(_LEAKY_SLOPE, inplace=True)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out = self.double_conv(x)
        out = out * self.fc3d(self.global_pooling(out))
        return self.final_act(out + self.shortcut(x))


class Channel_Attention(nn.Module):
    """Channel attention ala CBAM (max + avg pooling, MLP bersama tanpa reduksi)."""

    def __init__(self, channels: int) -> None:
        super().__init__()
        self.max_pool_3d = nn.AdaptiveMaxPool3d(1)
        self.avg_pool_3d = nn.AdaptiveAvgPool3d(1)
        self.shared_mlp = nn.Sequential(
            nn.Linear(channels, channels, bias=False),
            nn.LeakyReLU(_LEAKY_SLOPE, inplace=True),
            nn.Linear(channels, channels, bias=False),
        )
        self.sigmoid = nn.Sigmoid()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        b, c = x.shape[:2]
        max_feat = self.max_pool_3d(x).view(b, c)
        avg_feat = self.avg_pool_3d(x).view(b, c)
        attn = self.sigmoid(self.shared_mlp(max_feat) + self.shared_mlp(avg_feat))
        return x * attn.view(b, c, 1, 1, 1)


class Spatial_Attention(nn.Module):
    """Spatial attention ala CBAM: conv 3D atas [max, mean] sepanjang channel."""

    def __init__(self, kernel_size: int = 7) -> None:
        super().__init__()
        if kernel_size % 2 != 1:
            raise ValueError("kernel_size harus ganjil agar padding simetris")
        self.conv_3d = nn.Conv3d(
            2, 1, kernel_size=kernel_size, padding=kernel_size // 2, bias=False
        )
        self.sigmoid = nn.Sigmoid()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        max_map, _ = torch.max(x, dim=1, keepdim=True)
        avg_map = torch.mean(x, dim=1, keepdim=True)
        attn = self.sigmoid(self.conv_3d(torch.cat([max_map, avg_map], dim=1)))
        return x * attn


class MAB3D(nn.Module):
    """Multi-scale Attention Block: cabang conv dilasi paralel + channel & spatial attention."""

    def __init__(
        self,
        in_channels: int,
        out_channels: int,
        rates: Sequence[int] = (1, 2, 4, 8),
        spatial_kernel_size: int = 7,
    ) -> None:
        super().__init__()
        if out_channels % len(rates) != 0:
            raise ValueError("out_channels harus habis dibagi jumlah rates")
        branch_channels = out_channels // len(rates)
        self.branches = nn.ModuleList(
            [
                nn.Sequential(
                    nn.Conv3d(
                        in_channels,
                        branch_channels,
                        kernel_size=3,
                        padding=r,
                        dilation=r,
                        bias=False,
                    ),
                    nn.InstanceNorm3d(branch_channels, affine=True),
                    nn.LeakyReLU(_LEAKY_SLOPE, inplace=True),
                )
                for r in rates
            ]
        )
        self.channel_att = Channel_Attention(out_channels)
        self.spatial_att = Spatial_Attention(spatial_kernel_size)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out = torch.cat([branch(x) for branch in self.branches], dim=1)
        return self.spatial_att(self.channel_att(out))


class ResSEMABUNet3D(nn.Module):
    """3D U-Net dengan blok Res-SE, bottleneck MAB, dan MAB akhir. Output berupa logit."""

    def __init__(
        self,
        in_channels: int = 1,
        num_classes: int = 3,
        features: Sequence[int] = (32, 64, 128, 256),
        bottleneck: int = 512,
        reduction: int = 6,
    ) -> None:
        super().__init__()
        self.n_pool = len(features)

        self.enc = nn.ModuleList()
        prev = in_channels
        for f in features:
            self.enc.append(ResSeBlock3D(prev, f, f, reduction))
            prev = f
        self.pool = nn.MaxPool3d(2, 2)
        self.bottleneck = MAB3D(features[-1], bottleneck)

        self.up = nn.ModuleList()
        self.dec = nn.ModuleList()
        prev = bottleneck
        for f in reversed(features):
            self.up.append(nn.ConvTranspose3d(prev, f, kernel_size=2, stride=2))
            self.dec.append(ResSeBlock3D(2 * f, f, f, reduction))  # 2f: concat dengan skip
            prev = f

        self.final_mab = MAB3D(features[0], features[0])
        self.head = nn.Conv3d(features[0], num_classes, kernel_size=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        factor = 2**self.n_pool
        if any(s % factor != 0 for s in x.shape[2:]):
            raise ValueError(f"ukuran {tuple(x.shape[2:])} harus kelipatan {factor} per sumbu")
        skips = []
        for block in self.enc:
            x = block(x)
            skips.append(x)
            x = self.pool(x)
        x = self.bottleneck(x)
        for up, dec, skip in zip(self.up, self.dec, reversed(skips), strict=True):
            x = dec(torch.cat([skip, up(x)], dim=1))
        return self.head(self.final_mab(x))
