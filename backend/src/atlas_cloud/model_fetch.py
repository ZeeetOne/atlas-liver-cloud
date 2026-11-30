"""Resolve the model checkpoint: a local path or a gs:// URI (cached on disk)."""

from pathlib import Path


def fetch_model(uri: str, cache_dir: Path) -> Path:
    if not uri.startswith("gs://"):
        path = Path(uri)
        if not path.is_file():
            raise FileNotFoundError(f"Model file not found: {uri}")
        return path

    from google.cloud import storage

    bucket_name, _, object_name = uri[len("gs://") :].partition("/")
    if not bucket_name or not object_name:
        raise ValueError(f"Invalid GCS URI: {uri}")
    blob = storage.Client().bucket(bucket_name).blob(object_name)
    blob.reload()
    cache_dir = Path(cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    dest = cache_dir / Path(object_name).name
    if dest.is_file() and dest.stat().st_size == blob.size:
        return dest
    tmp = dest.with_suffix(dest.suffix + ".part")
    blob.download_to_filename(str(tmp))
    tmp.replace(dest)
    return dest
