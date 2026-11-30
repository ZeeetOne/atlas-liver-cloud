from datetime import timedelta

from atlas_cloud.storage import LocalBlobStore


def test_local_blob_roundtrip(tmp_path):
    store = LocalBlobStore(tmp_path / "root")
    src = tmp_path / "a.bin"
    src.write_bytes(b"abc")
    assert not store.exists("x/y.bin") and store.size("x/y.bin") is None
    store.upload(src, "x/y.bin", "application/octet-stream")
    assert store.exists("x/y.bin") and store.size("x/y.bin") == 3
    dest = tmp_path / "out" / "b.bin"
    store.download("x/y.bin", dest)
    assert dest.read_bytes() == b"abc"
    assert store.signed_put_url("x/y.bin", "text/plain", timedelta(minutes=5)).startswith("file://")
    assert "GET" in store.signed_get_url("x/y.bin", timedelta(minutes=5))


def test_gcs_blob_store_signing_requires_sa(monkeypatch):
    import google.auth
    import pytest
    from google.cloud import storage

    from atlas_cloud.storage import GcsBlobStore

    monkeypatch.setattr(google.auth, "default", lambda scopes=None: (object(), "p"))
    monkeypatch.setattr(
        storage,
        "Client",
        lambda project=None: type("C", (), {"bucket": lambda self, b: object()})(),
    )
    store = GcsBlobStore("p", "b")  # construct without signer is fine
    with pytest.raises(ValueError, match="SIGNING_SA_EMAIL"):
        store.signed_get_url("x", timedelta(minutes=1))
    with pytest.raises(ValueError, match="SIGNING_SA_EMAIL"):
        store.signed_put_url("x", "text/plain", timedelta(minutes=1))


def test_local_blob_delete(tmp_path):
    store = LocalBlobStore(tmp_path)
    src = tmp_path / "a.bin"
    src.write_bytes(b"abc")
    store.upload(src, "x/y.bin", "application/octet-stream")
    store.delete("x/y.bin")
    assert not store.exists("x/y.bin")
    store.delete("x/y.bin")  # idempotent


def test_signed_get_url_download_name(tmp_path):
    store = LocalBlobStore(tmp_path)
    url = store.signed_get_url("x/y.bin", timedelta(minutes=5), download_name="a_mask.nii.gz")
    assert "download_name=a_mask.nii.gz" in url
