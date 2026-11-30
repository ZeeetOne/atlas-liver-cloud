"""Logging setup shared by the API and worker (uvicorn leaves app loggers unconfigured)."""

import logging

_FORMAT = "%(levelname)s %(name)s: %(message)s"


def configure_logging(level: int = logging.INFO) -> None:
    """Idempotent: only installs a root handler when none exists."""
    root = logging.getLogger()
    if not root.handlers:
        logging.basicConfig(level=level, format=_FORMAT)
    elif root.level == logging.NOTSET or root.level > level:
        root.setLevel(level)
