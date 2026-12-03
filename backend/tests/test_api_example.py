from datetime import UTC, datetime

from fastapi.testclient import TestClient

from atlas_api.main import create_app
from atlas_cloud.jobs import InMemoryJobStore
from atlas_cloud.settings import Settings
from atlas_cloud.storage import LocalBlobStore

NOW = datetime(2026, 11, 30, 12, 0, tzinfo=UTC)


def make(tmp_path):
    settings = Settings(signing_sa_email="sa@x", gcp_project="p", gcs_bucket="b")
    app = create_app(settings, InMemoryJobStore(), LocalBlobStore(tmp_path), now=lambda: NOW)
    return TestClient(app)


def test_example_available(tmp_path):
    d = tmp_path / "examples" / "im4"
    d.mkdir(parents=True)
    for n in ("input", "mask", "uncertainty"):
        (d / f"{n}.nii.gz").write_bytes(b"x")
    r = make(tmp_path).get("/api/example")
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"input_url", "mask_url", "uncertainty_url"}
    assert "examples/im4/input.nii.gz" in body["input_url"]
    assert "download_name=im4.nii.gz" in body["input_url"]
    assert "examples/im4/mask.nii.gz" in body["mask_url"]
    assert "download_name=im4_mask.nii.gz" in body["mask_url"]
    assert "examples/im4/uncertainty.nii.gz" in body["uncertainty_url"]
    assert "download_name=im4_uncertainty.nii.gz" in body["uncertainty_url"]


def test_example_unavailable(tmp_path):
    r = make(tmp_path).get("/api/example")
    assert r.status_code == 404
    assert r.json() == {"detail": "example_unavailable"}


def test_example_unavailable_when_only_input_exists(tmp_path):
    d = tmp_path / "examples" / "im4"
    d.mkdir(parents=True)
    (d / "input.nii.gz").write_bytes(b"x")
    r = make(tmp_path).get("/api/example")
    assert r.status_code == 404
    assert r.json() == {"detail": "example_unavailable"}
