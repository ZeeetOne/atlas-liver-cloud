"""Bangun ``frontend/src/data/model-report.json`` (+ ``split.json``) untuk halaman Model.

Dijalankan lokal (bukan di CI, tidak ikut image Docker)::

    uv run python scripts/build_model_report.py --dataset <ATLAS train dir> \
        --run-dir <ref repo>/runs/percobaan_ccub_rmau --model ../models/best.pt

Evaluasi menjalankan ``segment()`` kita pada 8 kasus held-out (~20 menit di CPU), satu kasus
sekaligus. ``--skip-eval`` memakai ulang blok ``evaluation`` dari file output yang sudah ada.
JSON hanya berisi angka/teks ringkasan, tanpa data citra.
"""

import argparse
import csv
import json
import re
from collections import Counter
from collections.abc import Callable, Iterable, Sequence
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import SimpleITK as sitk

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = REPO_ROOT / "frontend" / "src" / "data"

README_IM4 = {
    "baseline": {"liver": 0.934, "tumor": 0.439},
    "resmab": {"liver": 0.949, "tumor": 0.588},
}
CITATION = {
    "text": "Quinton et al., 2023. A Tumour and Liver Automatic Segmentation (ATLAS) Dataset "
    "on Contrast-Enhanced Magnetic Resonance Imaging for Hepatocellular Carcinoma. Data 8(5), 79.",
    "doi": "https://doi.org/10.3390/data8050079",
    "source": "README.md (reference repo)",
}

EXPECTED_N_TRAIN = 52
EXPECTED_HELDOUT = ["im4", "im12", "im16", "im23", "im27", "im33", "im47", "im55"]

SegmentFn = Callable[[Path], sitk.Image]


# ---------------------------------------------------------------------------- helper murni


def dice(a: np.ndarray, b: np.ndarray) -> float:
    """Dice dua mask boolean; dua-duanya kosong -> 1.0."""
    a = np.asarray(a, bool)
    b = np.asarray(b, bool)
    total = int(a.sum()) + int(b.sum())
    if total == 0:
        return 1.0
    return 2.0 * int(np.logical_and(a, b).sum()) / total


def parse_log(path: Path) -> list[dict]:
    """Baca ``log.csv`` referensi; kolom ``detik`` diganti nama jadi ``seconds``."""
    rows = []
    with open(path, newline="") as f:
        for r in csv.DictReader(f):
            rows.append(
                {
                    "epoch": int(r["epoch"]),
                    "lr": float(r["lr"]),
                    "train_loss": float(r["train_loss"]),
                    "val_loss": float(r["val_loss"]),
                    "dice_liver": float(r["dice_liver"]),
                    "dice_tumor": float(r["dice_tumor"]),
                    "seconds": int(float(r["detik"])),
                }
            )
    return rows


def best_epoch(rows: Sequence[dict]) -> int:
    """Epoch dengan rata-rata Dice liver+tumor tertinggi (maks pertama, sama seperti train.py)."""
    means = [(r["dice_liver"] + r["dice_tumor"]) / 2 for r in rows]
    return int(rows[int(np.argmax(means))]["epoch"])


def label_volumes(labels: np.ndarray, spacing_zyx: Sequence[float]) -> tuple[float, float]:
    """(liver_ml, tumor_ml) = jumlah voxel x volume voxel (mm^3) / 1000."""
    voxel_ml = float(np.prod(spacing_zyx)) / 1000.0
    return float((labels == 1).sum()) * voxel_ml, float((labels == 2).sum()) * voxel_ml


def case_number(case_id: str) -> int:
    m = re.fullmatch(r"im(\d+)", case_id)
    if not m:
        raise ValueError(f"case id tidak valid: {case_id}")
    return int(m.group(1))


def heldout_ids(all_ids: Iterable[str], train_ids: Iterable[str]) -> list[str]:
    """Semua kasus di luar list train, urut nomor kasus (im4, im12, ...)."""
    train = set(train_ids)
    return sorted((c for c in all_ids if c not in train), key=case_number)


def split_json_text(train: Sequence[str], heldout: Sequence[str]) -> str:
    return json.dumps({"train": list(train), "heldout": list(heldout)}, indent=2) + "\n"


def check_split(
    train: Sequence[str],
    heldout: Sequence[str],
    n_train: int = EXPECTED_N_TRAIN,
    expected_heldout: Sequence[str] = EXPECTED_HELDOUT,
) -> None:
    """Gagal keras bila split tidak sesuai (mis. folder dataset/run yang salah)."""
    assert len(train) == n_train, f"jumlah train {len(train)} != {n_train}"
    assert list(heldout) == list(expected_heldout), (
        f"heldout {list(heldout)} != {list(expected_heldout)}"
    )


def check_geometry(case_id: str, what: str, a, b, atol: float = 1e-4) -> None:
    """Assert size, spacing, origin, direction sama (toleran float noise).

    ``a``/``b``: ``sitk.Image`` atau ``sitk.ImageFileReader`` setelah ``ReadImageInformation``.
    """
    assert tuple(a.GetSize()) == tuple(b.GetSize()), (
        f"{case_id}: size {what} {a.GetSize()} != {b.GetSize()}"
    )
    for name in ("Spacing", "Origin", "Direction"):
        va, vb = getattr(a, f"Get{name}")(), getattr(b, f"Get{name}")()
        assert np.allclose(va, vb, rtol=0.0, atol=atol), (
            f"{case_id}: {name.lower()} {what} {va} != {vb}"
        )


def write_text_lf(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


def mean_std(cases: Sequence[dict], keys: Sequence[str]) -> tuple[dict, dict]:
    """Rata-rata dan std populasi (ddof=0) per key."""
    mean = {k: round(float(np.mean([c[k] for c in cases])), 4) for k in keys}
    std = {k: round(float(np.std([c[k] for c in cases])), 4) for k in keys}
    return mean, std


def _spacing_zyx(img: sitk.Image) -> tuple[float, float, float]:
    x, y, z = img.GetSpacing()
    return (z, y, x)


def _image_path(dataset: Path, case_id: str) -> Path:
    return dataset / "imagesTr" / f"im{case_number(case_id)}.nii.gz"


def _label_path(dataset: Path, case_id: str) -> Path:
    return dataset / "labelsTr" / f"lb{case_number(case_id)}.nii.gz"


def dataset_case_ids(dataset: Path) -> list[str]:
    ids = [
        f"im{p.name.removeprefix('lb').removesuffix('.nii.gz')}"
        for p in (dataset / "labelsTr").glob("lb*.nii.gz")
    ]
    return sorted(ids, key=case_number)


# ---------------------------------------------------------------------------- blok laporan


def dataset_summary(dataset: Path, train_ids: Sequence[str]) -> dict:
    """Statistik dataset dari ``dataset.json``, ``patient_info_train.json`` dan ``labelsTr``."""
    meta = json.loads((dataset / "dataset.json").read_text(encoding="utf-8"))
    info = json.loads((dataset / "patient_info_train.json").read_text(encoding="utf-8"))
    ids = dataset_case_ids(dataset)
    train = set(train_ids)
    missing = train - set(ids)
    assert not missing, f"kasus train tidak ada di labelsTr: {sorted(missing)}"

    cases, spacings = [], []
    scanners, sequences, phases = Counter(), Counter(), Counter()
    for case_id in ids:
        p = info[str(case_number(case_id))]
        scanners[p["machine"]] += 1
        sequences[p["sequence"]] += 1
        phases[p["contrast_phase"]] += 1

        img = sitk.ReadImage(str(_label_path(dataset, case_id)))
        spacing = _spacing_zyx(img)
        spacings.append(spacing)
        liver, tumor = label_volumes(sitk.GetArrayFromImage(img), spacing)
        total = liver + tumor
        cases.append(
            {
                "id": case_id,
                "liver_ml": round(liver, 3),
                "tumor_ml": round(tumor, 3),
                "burden_pct": round(tumor / total * 100.0, 3) if total > 0 else 0.0,
                "split": "train" if case_id in train else "heldout",
            }
        )
        del img

    arr = np.array(spacings)
    spacing_range = {
        axis: {"min": round(float(arr[:, i].min()), 4), "max": round(float(arr[:, i].max()), 4)}
        for i, axis in enumerate(("z", "y", "x"))
    }
    n_train = sum(c["split"] == "train" for c in cases)

    def counts(c: Counter) -> dict:
        return dict(sorted(c.items()))

    return {
        "n_cases": len(ids),
        "licence": meta.get("licence"),
        "citation": CITATION,
        "split": {"train": n_train, "heldout": len(ids) - n_train},
        "scanners": counts(scanners),
        "sequences": counts(sequences),
        "phases": counts(phases),
        "spacing": spacing_range,
        "cases": cases,
    }


def evaluate(dataset: Path, case_ids: Sequence[str], segment_fn: SegmentFn) -> dict:
    """Jalankan ``segment_fn`` per kasus (satu per satu) dan bandingkan dengan label."""
    cases = []
    for case_id in case_ids:
        image_path, label_path = _image_path(dataset, case_id), _label_path(dataset, case_id)
        assert image_path.is_file(), f"{case_id}: image tidak ada ({image_path.name})"
        assert label_path.is_file(), f"{case_id}: label tidak ada ({label_path.name})"
        reader = sitk.ImageFileReader()
        reader.SetFileName(str(image_path))
        reader.ReadImageInformation()
        label_img = sitk.ReadImage(str(label_path))
        check_geometry(case_id, "image vs label", reader, label_img)

        print(f"evaluasi {case_id} ...", flush=True)
        pred_img = segment_fn(image_path)
        truth = sitk.GetArrayFromImage(label_img)
        pred = sitk.GetArrayFromImage(pred_img)
        check_geometry(case_id, "prediction vs label", pred_img, label_img)
        _, tumor_true = label_volumes(truth, _spacing_zyx(label_img))
        _, tumor_pred = label_volumes(pred, _spacing_zyx(pred_img))
        row = {
            "id": case_id,
            # Definisi resmi ATLAS: liver = label 1+2 (seluruh liver termasuk tumor).
            "dice_liver": round(dice(truth > 0, pred > 0), 4),
            "dice_tumor": round(dice(truth == 2, pred == 2), 4),
            "dice_liver_parenchyma": round(dice(truth == 1, pred == 1), 4),
            "tumor_ml_true": round(tumor_true, 3),
            "tumor_ml_pred": round(tumor_pred, 3),
        }
        print(f"  {row}", flush=True)
        cases.append(row)
        del truth, pred, pred_img, label_img

    mean, std = mean_std(cases, ["dice_liver", "dice_tumor", "dice_liver_parenchyma"])
    return {
        "method": "Our pipeline (segment()) vs labelsTr. Liver = labels 1+2 (whole liver incl. "
        "tumour, as in the ATLAS evaluation script); Tumour = label 2; dice_liver_parenchyma = "
        "label 1 only (secondary). Full-volume Dice in the original label geometry; mean and "
        "population std over the 8 held-out cases. Both masks empty counts as 1.0.",
        "cases": cases,
        "mean": mean,
        "std": std,
        "readme_im4": README_IM4,
    }


def training_block(log_rows: list[dict], patch: Sequence[int]) -> dict:
    seconds = [r["seconds"] for r in log_rows]

    def item(value, source: str, note: str | None = None) -> dict:
        d = {"value": value, "source": source}
        if note:
            d["note"] = note
        return d

    return {
        "epochs_logged": len(log_rows),
        "best_epoch": best_epoch(log_rows),
        "config": {
            "patch": item([int(p) for p in patch], "best.pt (patch key)"),
            "batch": item(2, "train.py defaults"),
            "iters": item(250, "train.py defaults", "iterations per epoch"),
            "lr": item(0.01, "train.py defaults; matches log.csv epoch 0"),
            "lr_schedule": item(
                "poly: lr = 0.01 * (1 - epoch / epochs) ** 0.9",
                "train.py",
                "SGD, Nesterov momentum 0.99, weight decay 3e-5",
            ),
            "planned_epochs": item(
                50,
                "README training command (--epochs 50); matches the log.csv lr column",
                "train.py default is 100",
            ),
            "loss": item("Cross-entropy + soft Dice (liver, tumor)", "train.py (DiceCELoss)"),
            "hardware": item(
                f"GPU node, CCUB cluster, mixed precision (fp16 autocast); "
                f"median {int(np.median(seconds))} s/epoch",
                "README.md; seconds from log.csv",
            ),
        },
        "log": log_rows,
    }


# ---------------------------------------------------------------------------- CLI


def main(argv: Sequence[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dataset", type=Path, required=True, help="folder ATLAS train")
    ap.add_argument("--run-dir", type=Path, required=True, help="folder run referensi")
    ap.add_argument("--model", type=Path, required=True, help="best.pt")
    ap.add_argument("--out", type=Path, default=DATA_DIR / "model-report.json")
    ap.add_argument("--split-out", type=Path, default=DATA_DIR / "split.json")
    ap.add_argument("--skip-eval", action="store_true", help="pakai ulang evaluation lama")
    ap.add_argument("--threads", type=int, default=4)
    args = ap.parse_args(argv)

    import torch

    from atlas_seg.checkpoint import load_model
    from atlas_seg.pipeline import segment

    torch.set_num_threads(args.threads)
    device = torch.device("cpu")

    log_rows = parse_log(args.run_dir / "log.csv")
    loaded = load_model(args.model, device)
    best = best_epoch(log_rows)
    assert loaded.epoch == best, f"epoch checkpoint {loaded.epoch} != best epoch log {best}"

    split = json.loads((args.run_dir / "split.json").read_text(encoding="utf-8"))
    train_ids = list(split["train"])
    all_ids = dataset_case_ids(args.dataset)
    heldout = heldout_ids(all_ids, train_ids)
    check_split(train_ids, heldout)
    write_text_lf(args.split_out, split_json_text(train_ids, heldout))
    print(f"split: {len(train_ids)} train, {len(heldout)} heldout -> {args.split_out}")

    if args.skip_eval:
        if args.out.is_file():
            evaluation = json.loads(args.out.read_text(encoding="utf-8")).get("evaluation")
            print(f"--skip-eval: evaluation disalin dari {args.out.name}")
        else:
            evaluation = None
            print(f"--skip-eval: {args.out.name} belum ada, evaluation = null")
    else:
        evaluation = evaluate(args.dataset, heldout, lambda p: segment(p, loaded, device)[0])

    report = {
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "model_epoch": loaded.epoch,
        "sources": {
            "model": args.model.name,
            "log": "log.csv",
            "split": "split.json",
            "train_defaults": "train.py",
            "readme": "README.md",
            "dataset": "dataset.json",
            "patient_info": "patient_info_train.json",
            "labels": "labelsTr/lbN.nii.gz",
        },
        "training": training_block(log_rows, loaded.patch),
        "dataset": dataset_summary(args.dataset, train_ids),
        "evaluation": evaluation,
    }
    write_text_lf(args.out, json.dumps(report, indent=2) + "\n")
    print(f"report -> {args.out}")


if __name__ == "__main__":
    main()
