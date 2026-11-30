"""Blob storage: GCS (production) and local filesystem (tests/dev)."""

import shutil
from datetime import timedelta
from pathlib import Path
from typing import Protocol
from urllib.parse import quote


class BlobStore(Protocol):
    def signed_put_url(
        self,
        path: str,
        content_type: str,
        expires: timedelta,
        headers: dict[str, str] | None = None,
    ) -> str: ...
    def signed_get_url(
        self, path: str, expires: timedelta, download_name: str | None = None
    ) -> str: ...
    def delete(self, path: str) -> None: ...
    def exists(self, path: str) -> bool: ...
    def size(self, path: str) -> int | None: ...
    def download(self, path: str, dest: Path) -> None: ...
    def upload(self, src: Path, path: str, content_type: str) -> None: ...


class LocalBlobStore:
    def __init__(self, root: Path) -> None:
        self.root = Path(root)

    def _p(self, path: str) -> Path:
        return self.root / path

    def signed_put_url(
        self,
        path: str,
        content_type: str,
        expires: timedelta,
        headers: dict[str, str] | None = None,
    ) -> str:
        return f"{self._p(path).resolve().as_uri()}?method=PUT"

    def signed_get_url(
        self, path: str, expires: timedelta, download_name: str | None = None
    ) -> str:
        url = f"{self._p(path).resolve().as_uri()}?method=GET"
        if download_name:
            url += f"&download_name={quote(download_name)}"
        return url

    def delete(self, path: str) -> None:
        self._p(path).unlink(missing_ok=True)

    def exists(self, path: str) -> bool:
        return self._p(path).is_file()

    def size(self, path: str) -> int | None:
        p = self._p(path)
        return p.stat().st_size if p.is_file() else None

    def download(self, path: str, dest: Path) -> None:
        dest = Path(dest)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(self._p(path), dest)

    def upload(self, src: Path, path: str, content_type: str) -> None:
        target = self._p(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, target)


class GcsBlobStore:
    """Signs V4 URLs through IAM signBlob (no key file) using the ADC access token."""

    def __init__(self, project: str, bucket: str, signing_sa_email: str = "") -> None:
        import google.auth
        from google.cloud import storage

        self._sa = signing_sa_email
        self._credentials, _ = google.auth.default(
            scopes=["https://www.googleapis.com/auth/cloud-platform"]
        )
        self._bucket = storage.Client(project=project).bucket(bucket)

    def _require_signer(self) -> str:
        if not self._sa:
            raise ValueError("SIGNING_SA_EMAIL must be set to sign GCS URLs")
        return self._sa

    def _token(self) -> str:
        from google.auth.transport.requests import Request

        creds = self._credentials
        # `valid` is False when there is no token or it is (about to be) expired.
        if not creds.valid:
            creds.refresh(Request())
        return creds.token

    def signed_put_url(
        self,
        path: str,
        content_type: str,
        expires: timedelta,
        headers: dict[str, str] | None = None,
    ) -> str:
        sa = self._require_signer()
        return self._bucket.blob(path).generate_signed_url(
            version="v4",
            expiration=expires,
            method="PUT",
            content_type=content_type,
            headers=headers,
            service_account_email=sa,
            access_token=self._token(),
        )

    def signed_get_url(
        self, path: str, expires: timedelta, download_name: str | None = None
    ) -> str:
        sa = self._require_signer()
        disposition = f'attachment; filename="{download_name}"' if download_name else None
        return self._bucket.blob(path).generate_signed_url(
            version="v4",
            expiration=expires,
            method="GET",
            response_disposition=disposition,
            service_account_email=sa,
            access_token=self._token(),
        )

    def delete(self, path: str) -> None:
        from google.api_core.exceptions import NotFound

        try:
            self._bucket.blob(path).delete()
        except NotFound:
            pass

    def exists(self, path: str) -> bool:
        return self._bucket.blob(path).exists()

    def size(self, path: str) -> int | None:
        blob = self._bucket.get_blob(path)
        return blob.size if blob is not None else None

    def download(self, path: str, dest: Path) -> None:
        dest = Path(dest)
        dest.parent.mkdir(parents=True, exist_ok=True)
        self._bucket.blob(path).download_to_filename(str(dest))

    def upload(self, src: Path, path: str, content_type: str) -> None:
        self._bucket.blob(path).upload_from_filename(str(src), content_type=content_type)
