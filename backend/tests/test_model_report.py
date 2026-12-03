"""Test helper murni dari ``scripts/build_model_report.py`` (script tidak ikut image Docker)."""

import importlib
import json
import sys
from pathlib import Path

import numpy as np
import pytest
import SimpleITK as sitk

SCRIPTS_DIR = Path(__file__).resolve().parent.parent / "scripts"


@pytest.fixture(scope="module")
def report():
    sys.path.insert(0, str(SCRIPTS_DIR))
    try:
        yield importlib.import_module("build_model_report")
    finally:
        sys.path.remove(str(SCRIPTS_DIR))


LOG_HEADER = "epoch,lr,train_loss,val_loss,dice_liver,dice_tumor,detik\n"


def test_dice_basic(report):
    a = np.array([1, 1, 0, 0], bool)
    b = np.array([1, 0, 1, 0], bool)
    assert report.dice(a, b) == pytest.approx(0.5)
    assert report.dice(a, a) == pytest.approx(1.0)


def test_dice_both_empty_is_one(report):
    z = np.zeros((2, 2, 2), bool)
    assert report.dice(z, z) == 1.0


def test_dice_one_empty_is_zero(report):
    z = np.zeros(4, bool)
    assert report.dice(z, np.array([1, 0, 0, 0], bool)) == 0.0


def test_parse_log(report, tmp_path):
    p = tmp_path / "log.csv"
    p.write_text(
        LOG_HEADER + "0,0.01000,1.0846,1.0467,0.5681,0.0000,175\n1,0.00982,0.9,0.95,0.6,0.1,154\n"
    )
    rows = report.parse_log(p)
    assert rows[0] == {
        "epoch": 0,
        "lr": 0.01,
        "train_loss": 1.0846,
        "val_loss": 1.0467,
        "dice_liver": 0.5681,
        "dice_tumor": 0.0,
        "seconds": 175,
    }
    assert rows[1]["epoch"] == 1
    assert isinstance(rows[1]["seconds"], int)


def test_best_epoch_uses_mean_dice_first_max(report):
    rows = [
        {"epoch": 0, "dice_liver": 0.9, "dice_tumor": 0.1},  # mean 0.5
        {"epoch": 1, "dice_liver": 0.8, "dice_tumor": 0.7},  # mean 0.75 (first max)
        {"epoch": 2, "dice_liver": 0.95, "dice_tumor": 0.4},  # mean 0.675
        {"epoch": 3, "dice_liver": 0.7, "dice_tumor": 0.8},  # mean 0.75 (tie, later)
    ]
    assert report.best_epoch(rows) == 1


def test_label_volumes(report):
    labels = np.zeros((10, 10, 20), np.uint8)
    labels.reshape(-1)[:1000] = 1
    labels.reshape(-1)[1000:1250] = 2
    liver, tumor = report.label_volumes(labels, (2.0, 1.0, 1.0))
    assert liver == pytest.approx(2.0)
    assert tumor == pytest.approx(0.5)


def test_heldout_ids_numeric_order(report):
    all_ids = [f"im{i}" for i in range(6)]
    assert report.heldout_ids(all_ids, ["im0", "im3", "im1"]) == ["im2", "im4", "im5"]


def test_split_json_text_exact(report):
    text = report.split_json_text(["im56", "im7"], ["im4", "im12"])
    expected = (
        "{\n"
        '  "train": [\n'
        '    "im56",\n'
        '    "im7"\n'
        "  ],\n"
        '  "heldout": [\n'
        '    "im4",\n'
        '    "im12"\n'
        "  ]\n"
        "}\n"
    )
    assert text == expected


def test_write_text_lf(report, tmp_path):
    p = tmp_path / "x.json"
    report.write_text_lf(p, "a\nb\n")
    assert p.read_bytes() == b"a\nb\n"


def test_mean_std(report):
    cases = [{"dice_liver": 0.9, "dice_tumor": 0.5}, {"dice_liver": 0.7, "dice_tumor": 0.3}]
    mean, std = report.mean_std(cases, ["dice_liver", "dice_tumor"])
    assert mean == pytest.approx({"dice_liver": 0.8, "dice_tumor": 0.4})
    assert std == pytest.approx({"dice_liver": 0.1, "dice_tumor": 0.1})


def _write_case(root: Path, case: str, labels: np.ndarray, spacing_xyz=(1.0, 1.0, 2.0)) -> None:
    (root / "imagesTr").mkdir(exist_ok=True)
    (root / "labelsTr").mkdir(exist_ok=True)
    img = sitk.GetImageFromArray((labels.astype(np.float32) + 1.0) * 10.0)
    img.SetSpacing(spacing_xyz)
    lbl = sitk.GetImageFromArray(labels.astype(np.uint8))
    lbl.SetSpacing(spacing_xyz)
    n = case.removeprefix("im")
    sitk.WriteImage(img, str(root / "imagesTr" / f"im{n}.nii.gz"))
    sitk.WriteImage(lbl, str(root / "labelsTr" / f"lb{n}.nii.gz"))


def _labels(liver: int, tumor: int) -> np.ndarray:
    a = np.zeros((4, 5, 6), np.uint8)
    a.reshape(-1)[:liver] = 1
    a.reshape(-1)[liver : liver + tumor] = 2
    return a


def test_evaluate_with_fake_segment(report, tmp_path):
    _write_case(tmp_path, "im1", _labels(20, 10))
    _write_case(tmp_path, "im2", _labels(30, 0))
    seen = []

    def fake_segment(image_path: Path) -> sitk.Image:
        seen.append(image_path.name)
        n = image_path.name.removeprefix("im").removesuffix(".nii.gz")
        lbl = sitk.ReadImage(str(tmp_path / "labelsTr" / f"lb{n}.nii.gz"))
        arr = sitk.GetArrayFromImage(lbl)
        if n == "1":
            arr = np.where(arr == 2, 1, arr).astype(np.uint8)  # tumor terlewat seluruhnya
        out = sitk.GetImageFromArray(arr)
        out.CopyInformation(lbl)
        return out

    ev = report.evaluate(tmp_path, ["im1", "im2"], fake_segment)
    assert seen == ["im1.nii.gz", "im2.nii.gz"]
    c1, c2 = ev["cases"]
    assert c1["id"] == "im1"
    assert c1["dice_tumor"] == 0.0
    # official ATLAS liver = labels 1+2: tumour predicted as liver does not hurt dice_liver
    assert c1["dice_liver"] == 1.0
    assert c1["dice_liver_parenchyma"] == pytest.approx(2 * 20 / (20 + 30))
    assert c1["tumor_ml_true"] == pytest.approx(10 * 2.0 / 1000)
    assert c1["tumor_ml_pred"] == 0.0
    assert c2["dice_liver"] == 1.0 and c2["dice_tumor"] == 1.0
    assert ev["mean"]["dice_tumor"] == pytest.approx(0.5)
    assert ev["std"]["dice_tumor"] == pytest.approx(0.5)
    assert ev["mean"]["dice_liver_parenchyma"] == pytest.approx(0.9)
    assert "labels 1+2" in ev["method"]
    assert ev["readme_im4"] == {
        "baseline": {"liver": 0.934, "tumor": 0.439},
        "resmab": {"liver": 0.949, "tumor": 0.588},
    }


def test_evaluate_rejects_shape_mismatch(report, tmp_path):
    _write_case(tmp_path, "im1", _labels(5, 0))
    other = sitk.GetImageFromArray(np.zeros((3, 3, 3), np.uint8))
    sitk.WriteImage(other, str(tmp_path / "labelsTr" / "lb1.nii.gz"))
    with pytest.raises(AssertionError, match="im1"):
        report.evaluate(tmp_path, ["im1"], lambda p: other)


def test_dataset_summary(report, tmp_path):
    _write_case(tmp_path, "im0", _labels(30, 10), spacing_xyz=(1.0, 1.0, 2.0))
    _write_case(tmp_path, "im1", _labels(40, 0), spacing_xyz=(0.5, 0.5, 3.0))
    (tmp_path / "dataset.json").write_text(json.dumps({"licence": "CC BY-NC-SA 4.0"}))
    info = {
        "0": {"machine": "Skyra", "sequence": "VIBE", "contrast_phase": "arterial"},
        "1": {"machine": "Aera", "sequence": "VIBE", "contrast_phase": "portal"},
    }
    (tmp_path / "patient_info_train.json").write_text(json.dumps(info))
    ds = report.dataset_summary(tmp_path, train_ids=["im1"])
    assert ds["n_cases"] == 2
    assert ds["licence"] == "CC BY-NC-SA 4.0"
    assert ds["split"] == {"train": 1, "heldout": 1}
    assert ds["scanners"] == {"Aera": 1, "Skyra": 1}
    assert ds["sequences"] == {"VIBE": 2}
    assert ds["phases"] == {"arterial": 1, "portal": 1}
    assert ds["spacing"]["z"] == {"min": 2.0, "max": 3.0}
    assert ds["spacing"]["x"] == {"min": 0.5, "max": 1.0}
    c0, c1 = ds["cases"]
    assert c0["id"] == "im0" and c0["split"] == "heldout"
    assert c0["liver_ml"] == pytest.approx(0.06)
    assert c0["tumor_ml"] == pytest.approx(0.02)
    assert c0["burden_pct"] == pytest.approx(25.0)
    assert c1["split"] == "train" and c1["burden_pct"] == 0.0


def test_evaluate_rejects_missing_image(report, tmp_path):
    _write_case(tmp_path, "im1", _labels(5, 0))
    (tmp_path / "imagesTr" / "im1.nii.gz").unlink()
    with pytest.raises(AssertionError, match="im1: image"):
        report.evaluate(tmp_path, ["im1"], lambda p: pytest.fail("segment must not run"))


def test_evaluate_rejects_missing_label(report, tmp_path):
    _write_case(tmp_path, "im1", _labels(5, 0))
    (tmp_path / "labelsTr" / "lb1.nii.gz").unlink()
    with pytest.raises(AssertionError, match="im1: label"):
        report.evaluate(tmp_path, ["im1"], lambda p: pytest.fail("segment must not run"))


def _pred_like_label(root: Path, n: str, **changes) -> sitk.Image:
    lbl = sitk.ReadImage(str(root / "labelsTr" / f"lb{n}.nii.gz"))
    out = sitk.GetImageFromArray(sitk.GetArrayFromImage(lbl))
    out.CopyInformation(lbl)
    if "spacing" in changes:
        out.SetSpacing(changes["spacing"])
    if "origin" in changes:
        out.SetOrigin(changes["origin"])
    return out


@pytest.mark.parametrize(
    "changes, match",
    [({"spacing": (1.0, 1.0, 2.5)}, "spacing"), ({"origin": (0.0, 0.0, 5.0)}, "origin")],
)
def test_evaluate_rejects_prediction_geometry_mismatch(report, tmp_path, changes, match):
    _write_case(tmp_path, "im1", _labels(5, 0))
    with pytest.raises(AssertionError, match=f"im1: {match} prediction"):
        report.evaluate(tmp_path, ["im1"], lambda p: _pred_like_label(tmp_path, "1", **changes))


def test_evaluate_tolerates_spacing_float_noise(report, tmp_path):
    _write_case(tmp_path, "im1", _labels(5, 0))
    ev = report.evaluate(
        tmp_path, ["im1"], lambda p: _pred_like_label(tmp_path, "1", spacing=(1.0, 1.0, 2.00001))
    )
    assert ev["cases"][0]["dice_liver"] == 1.0


def test_evaluate_rejects_image_label_spacing_mismatch(report, tmp_path):
    _write_case(tmp_path, "im1", _labels(5, 0))
    lbl = sitk.ReadImage(str(tmp_path / "labelsTr" / "lb1.nii.gz"))
    lbl.SetSpacing((1.0, 1.0, 3.0))
    sitk.WriteImage(lbl, str(tmp_path / "labelsTr" / "lb1.nii.gz"))
    with pytest.raises(AssertionError, match="im1: spacing image vs label"):
        report.evaluate(tmp_path, ["im1"], lambda p: pytest.fail("segment must not run"))


def test_check_split_accepts_expected(report):
    report.check_split([f"t{i}" for i in range(52)], list(report.EXPECTED_HELDOUT))
    assert report.EXPECTED_HELDOUT == [
        "im4", "im12", "im16", "im23", "im27", "im33", "im47", "im55"
    ]  # fmt: skip


def test_check_split_rejects_wrong_train_count(report):
    with pytest.raises(AssertionError, match="train"):
        report.check_split([f"t{i}" for i in range(51)], list(report.EXPECTED_HELDOUT))


def test_check_split_rejects_wrong_heldout(report):
    with pytest.raises(AssertionError, match="heldout"):
        report.check_split([f"t{i}" for i in range(52)], ["im4", "im12"])


def test_evaluate_whole_liver_dice_counts_missed_foreground(report, tmp_path):
    _write_case(tmp_path, "im1", _labels(20, 10))

    def fake_segment(image_path: Path) -> sitk.Image:
        lbl = sitk.ReadImage(str(tmp_path / "labelsTr" / "lb1.nii.gz"))
        arr = sitk.GetArrayFromImage(lbl)
        arr = np.where(arr == 2, 0, arr).astype(np.uint8)  # tumour predicted as background
        out = sitk.GetImageFromArray(arr)
        out.CopyInformation(lbl)
        return out

    c = report.evaluate(tmp_path, ["im1"], fake_segment)["cases"][0]
    assert c["dice_liver"] == pytest.approx(2 * 20 / (30 + 20))
    assert c["dice_liver_parenchyma"] == 1.0
    assert c["dice_tumor"] == 0.0
