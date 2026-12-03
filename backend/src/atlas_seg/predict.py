"""CLI: ``python -m atlas_seg.predict IN OUT --model PATH [--uncertainty PATH] [--device cpu|cuda]
[--threads N]``."""

import argparse
import json
import time
from pathlib import Path

import SimpleITK as sitk
import torch

from atlas_seg.checkpoint import load_model
from atlas_seg.pipeline import Stage, segment


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="Segmentasi liver + tumor dari MRI NIfTI.")
    ap.add_argument("input", type=Path)
    ap.add_argument("output", type=Path)
    ap.add_argument("--model", type=Path, required=True)
    ap.add_argument("--uncertainty", type=Path, default=None, help="Output peta uncertainty NIfTI.")
    ap.add_argument("--device", choices=["cpu", "cuda"], default="cpu")
    ap.add_argument("--threads", type=int, default=None)
    args = ap.parse_args(argv)

    if args.threads:
        torch.set_num_threads(args.threads)
    device = torch.device(args.device)

    t0 = time.perf_counter()
    loaded = load_model(args.model, device)
    durations = {"load_model": time.perf_counter() - t0}

    marks: list[tuple[str, float]] = []

    def on_stage(name: Stage) -> None:
        marks.append((name, time.perf_counter()))

    info: dict = {}
    mask, uncertainty, summary = segment(
        args.input, loaded, device, on_stage=on_stage, on_info=info.update
    )
    end = time.perf_counter()
    for (name, start), nxt in zip(marks, [m[1] for m in marks[1:]] + [end]):
        durations[name] = nxt - start
    sitk.WriteImage(mask, str(args.output))
    if args.uncertainty is not None:
        sitk.WriteImage(uncertainty, str(args.uncertainty))

    out = {"summary": summary.to_dict(), "pipeline_info": info, "durations_s": durations}
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
