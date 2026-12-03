from atlas_cloud.deps import build_stores
from atlas_cloud.jobs import InMemoryJobStore
from atlas_cloud.settings import Settings
from atlas_cloud.storage import LocalBlobStore


def test_comma_separated_lists(monkeypatch):
    monkeypatch.setenv("GCP_PROJECT", "p")
    monkeypatch.setenv("GCS_BUCKET", "b")
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://a,https://b")
    monkeypatch.setenv("PUSH_AUTH_EMAILS", "x@y.z, w@y.z")
    s = Settings(_env_file=None)
    assert s.allowed_origins == ["https://a", "https://b"]
    assert s.push_auth_emails == ["x@y.z", "w@y.z"]
    assert s.daily_job_quota == 10 and s.max_upload_bytes == 200 * 1024 * 1024


def test_empty_lists_default(monkeypatch):
    monkeypatch.setenv("GCP_PROJECT", "p")
    monkeypatch.setenv("GCS_BUCKET", "b")
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)
    monkeypatch.delenv("PUSH_AUTH_EMAILS", raising=False)
    s = Settings(_env_file=None)
    assert s.allowed_origins == [] and s.push_auth_emails == []


def test_example_prefix_default_and_override(monkeypatch):
    monkeypatch.setenv("GCP_PROJECT", "p")
    monkeypatch.setenv("GCS_BUCKET", "b")
    monkeypatch.delenv("EXAMPLE_PREFIX", raising=False)
    assert Settings(_env_file=None).example_prefix == "examples/im4/"
    monkeypatch.setenv("EXAMPLE_PREFIX", "ex/other/")
    assert Settings(_env_file=None).example_prefix == "ex/other/"


def test_build_stores_fakes():
    s = Settings(gcp_project="p", gcs_bucket="b", use_fakes=True)
    jobs, blobs = build_stores(s)
    assert isinstance(jobs, InMemoryJobStore) and isinstance(blobs, LocalBlobStore)


def test_firestore_database_default_and_override(monkeypatch):
    monkeypatch.setenv("GCP_PROJECT", "p")
    monkeypatch.setenv("GCS_BUCKET", "b")
    monkeypatch.delenv("FIRESTORE_DATABASE", raising=False)
    assert Settings(_env_file=None).firestore_database == "(default)"
    monkeypatch.setenv("FIRESTORE_DATABASE", "atlas-db")
    assert Settings(_env_file=None).firestore_database == "atlas-db"


def test_build_stores_passes_firestore_database(monkeypatch):
    import google.cloud.firestore as fs

    from atlas_cloud import storage

    seen = {}

    class FakeClient:
        def __init__(self, **kwargs):
            seen.update(kwargs)

    class FakeGcs:
        def __init__(self, *args, **kwargs):
            pass

    monkeypatch.setattr(fs, "Client", FakeClient)
    monkeypatch.setattr(storage, "GcsBlobStore", FakeGcs)
    s = Settings(gcp_project="p", gcs_bucket="b", firestore_database="atlas-db")
    build_stores(s)
    assert seen == {"project": "p", "database": "atlas-db"}


def test_worker_threads_default_auto_and_override(monkeypatch):
    monkeypatch.setenv("GCP_PROJECT", "p")
    monkeypatch.setenv("GCS_BUCKET", "b")
    monkeypatch.delenv("WORKER_THREADS", raising=False)
    assert Settings(_env_file=None).worker_threads == 0
    monkeypatch.setenv("WORKER_THREADS", "4")
    assert Settings(_env_file=None).worker_threads == 4
