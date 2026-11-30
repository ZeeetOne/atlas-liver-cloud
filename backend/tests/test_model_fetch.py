import sys
import types
from pathlib import Path

import pytest

from atlas_cloud.model_fetch import fetch_model


def test_local_path_returned_as_is(tmp_path):
    f = tmp_path / "best.pt"
    f.write_bytes(b"x")
    assert fetch_model(str(f), tmp_path / "cache") == f


def test_local_missing_raises(tmp_path):
    with pytest.raises(FileNotFoundError):
        fetch_model(str(tmp_path / "nope.pt"), tmp_path / "cache")


class _FakeBlob:
    def __init__(self, data: bytes, calls: list):
        self.size = len(data)
        self._data = data
        self._calls = calls

    def reload(self):
        pass

    def download_to_filename(self, dest):
        self._calls.append(dest)
        Path(dest).write_bytes(self._data)


def _install_fake_storage(monkeypatch, data: bytes, calls: list):
    class Client:
        def bucket(self, name):
            assert name == "bkt"
            return types.SimpleNamespace(blob=lambda obj: _FakeBlob(data, calls))

    storage = types.ModuleType("google.cloud.storage")
    storage.Client = Client
    monkeypatch.setitem(sys.modules, "google.cloud.storage", storage)
    import google.cloud

    monkeypatch.setattr(google.cloud, "storage", storage, raising=False)


def test_gcs_downloads_once(tmp_path, monkeypatch):
    calls: list = []
    _install_fake_storage(monkeypatch, b"weights", calls)
    cache = tmp_path / "cache"
    p = fetch_model("gs://bkt/models/best.pt", cache)
    assert p == cache / "best.pt" and p.read_bytes() == b"weights"
    assert fetch_model("gs://bkt/models/best.pt", cache) == p
    assert len(calls) == 1


def test_gcs_redownloads_on_size_mismatch(tmp_path, monkeypatch):
    calls: list = []
    _install_fake_storage(monkeypatch, b"weights", calls)
    cache = tmp_path / "cache"
    cache.mkdir()
    (cache / "best.pt").write_bytes(b"x")
    fetch_model("gs://bkt/models/best.pt", cache)
    assert len(calls) == 1
