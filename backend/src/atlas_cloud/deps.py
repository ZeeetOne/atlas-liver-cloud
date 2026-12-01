"""Wiring of stores from settings."""

import tempfile
from pathlib import Path

from atlas_cloud.jobs import InMemoryJobStore, JobStore
from atlas_cloud.settings import Settings
from atlas_cloud.storage import BlobStore, LocalBlobStore


def build_stores(settings: Settings) -> tuple[JobStore, BlobStore]:
    if settings.use_fakes:
        return (
            InMemoryJobStore(),
            LocalBlobStore(Path(tempfile.gettempdir()) / "atlas-fake-blobs"),
        )
    from atlas_cloud.jobs import FirestoreJobStore
    from atlas_cloud.storage import GcsBlobStore

    return (
        FirestoreJobStore(settings.gcp_project, settings.firestore_database),
        GcsBlobStore(settings.gcp_project, settings.gcs_bucket, settings.signing_sa_email),
    )
