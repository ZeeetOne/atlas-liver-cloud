from atlas_cloud.paths import (
    mask_download_name,
    normalize_ext,
    parse_upload_path,
    result_path,
    uncertainty_path,
    upload_path,
)


def test_upload_and_result_paths():
    assert upload_path("abc", ".nii.gz") == "uploads/abc/input.nii.gz"
    assert upload_path("abc", ".nii") == "uploads/abc/input.nii"
    assert result_path("abc") == "results/abc/mask.nii.gz"
    assert uncertainty_path("abc") == "results/abc/uncertainty.nii.gz"


def test_parse_upload_path():
    assert parse_upload_path("uploads/abc/input.nii.gz") == ("abc", ".nii.gz")
    assert parse_upload_path("uploads/abc/input.nii") == ("abc", ".nii")
    assert parse_upload_path("results/abc/mask.nii.gz") is None
    assert parse_upload_path("uploads/abc/other.nii.gz") is None
    assert parse_upload_path("uploads/a/b/input.nii.gz") is None


def test_normalize_ext():
    assert normalize_ext("Scan.NII.GZ") == ".nii.gz"
    assert normalize_ext("scan.nii") == ".nii"
    assert normalize_ext("x.zip") is None
    assert normalize_ext("nii") is None


def test_mask_download_name():
    assert mask_download_name("Scan.NII.GZ") == "Scan_mask.nii.gz"
    assert mask_download_name("a.nii") == "a_mask.nii.gz"
    assert mask_download_name('scan "x".NII.GZ') == "scan__x__mask.nii.gz"
    assert mask_download_name("../../etc/pa ss.nii.gz") == ".._.._etc_pa_ss_mask.nii.gz"
    assert mask_download_name("pasién.nii") == "pasi_n_mask.nii.gz"
    assert mask_download_name("...nii") == "mask.nii.gz"
    assert mask_download_name("_.nii.gz") == "mask.nii.gz"
    long = mask_download_name("a" * 200 + ".nii.gz")
    assert len(long) == 100 and long.endswith("_mask.nii.gz")
