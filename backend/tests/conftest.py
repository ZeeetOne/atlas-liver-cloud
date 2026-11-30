"""Fixture bersama; test yang butuh file besar di-skip bila file tidak ada."""

import os
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent


@pytest.fixture(scope="session")
def model_path() -> Path:
    path = Path(os.environ.get("ATLAS_MODEL_PATH", BACKEND_DIR.parent / "models" / "best.pt"))
    if not path.is_file():
        pytest.skip(f"checkpoint tidak ditemukan: {path}")
    return path


@pytest.fixture(scope="session")
def ref_repo() -> Path:
    raw = os.environ.get("ATLAS_REF_REPO")
    if not raw or not Path(raw).is_dir():
        pytest.skip("ATLAS_REF_REPO tidak diset / tidak ada")
    return Path(raw)
