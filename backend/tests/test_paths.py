from atlas_cloud.paths import normalize_ext, parse_upload_path, result_path, upload_path


def test_upload_and_result_paths():
    assert upload_path("abc", ".nii.gz") == "uploads/abc/input.nii.gz"
    assert upload_path("abc", ".nii") == "uploads/abc/input.nii"
    assert result_path("abc") == "results/abc/mask.nii.gz"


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
