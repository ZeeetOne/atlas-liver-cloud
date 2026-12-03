"""Runtime configuration, read from environment variables."""

from functools import lru_cache
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    gcp_project: str
    gcs_bucket: str
    firestore_database: str = "(default)"
    model_gcs_uri: str = ""
    daily_job_quota: int = 10
    max_active_jobs: int = 4
    max_upload_bytes: int = 200 * 1024 * 1024
    job_ttl_days: int = 7
    allowed_origins: Annotated[list[str], NoDecode] = []
    signing_sa_email: str = ""
    push_auth_audience: str = ""
    push_auth_emails: Annotated[list[str], NoDecode] = []
    use_fakes: bool = False
    # Bucket prefix holding the demo example: input.nii.gz, mask.nii.gz, uncertainty.nii.gz.
    example_prefix: str = "examples/im4/"
    # Worker only: torch intra-op threads. 0 = auto (min of CPU affinity and cgroup quota).
    worker_threads: int = Field(default=0, ge=0)

    @field_validator("allowed_origins", "push_auth_emails", mode="before")
    @classmethod
    def _split_csv(cls, v):
        if isinstance(v, str):
            return [p.strip() for p in v.split(",") if p.strip()]
        return v


@lru_cache
def get_settings() -> Settings:
    return Settings()
