"""Filesystem layout for StomstunnerStudio artifacts.

Everything StomstunnerStudio writes lives under a single root (``~/.stomstunnerstudio`` by
default). The root is resolved through ``STOMSTUNNERSTUDIO_HOME`` so tests — and users
who keep media on another drive — can relocate it without touching code.

Layout::

    <root>/
      media/            source videos, one directory per source id
      work/<job_id>/    stage intermediates (audio, transcript, crop path)
      exports/          finished clips
      stomstunnerstudio.db SQLite database
      config.json       settings (secrets live in the OS keyring)
"""

from __future__ import annotations

import logging
import os
from pathlib import Path

log = logging.getLogger(__name__)

ENV_HOME = "STOMSTUNNERSTUDIO_HOME"
LEGACY_ENV_HOME = "AUTOCLIP_HOME"

DEFAULT_DIR_NAME = ".stomstunnerstudio"

LEGACY_DIR_NAME = ".autoclip"
PREVIOUS_DIR_NAME = ".clipforge"


def root() -> Path:
    """Return the StomstunnerStudio home directory.

    Resolved fresh on every call rather than cached at import time, so tests
    that patch the workspace-home environment variable take effect without reloading the module.
    """
    override = os.environ.get(ENV_HOME) or os.environ.get(LEGACY_ENV_HOME)
    if override:
        return Path(override).expanduser().resolve()

    default = Path.home() / DEFAULT_DIR_NAME
    if not default.exists():
        for name in (LEGACY_DIR_NAME, PREVIOUS_DIR_NAME):
            legacy = Path.home() / name
            if legacy.is_dir():
                log.info("Using existing workspace data at %s.", legacy)
                return legacy.resolve()

    return default.resolve()


def media_dir() -> Path:
    return root() / "media"


def work_dir() -> Path:
    return root() / "work"


def exports_dir() -> Path:
    return root() / "exports"


DB_NAME = "stomstunnerstudio.db"
LEGACY_DB_NAME = "autoclip.db"
PREVIOUS_DB_NAME = "clipforge.db"


def db_path() -> Path:
    """Return the SQLite database path.

    Adopts a pre-rename database in place rather than starting an empty one
    beside it, which would silently orphan every job the user already has.
    """
    base = root()
    current = base / DB_NAME
    if not current.exists():
        for name in (LEGACY_DB_NAME, PREVIOUS_DB_NAME):
            legacy = base / name
            if legacy.is_file():
                return legacy
    return current


def config_path() -> Path:
    return root() / "config.json"


def job_work_dir(job_id: str) -> Path:
    """Return the per-job scratch directory for pipeline stage artifacts."""
    return work_dir() / job_id


def source_media_dir(source_id: str) -> Path:
    """Return the directory holding a source's downloaded/uploaded media."""
    return media_dir() / source_id


def ensure_layout() -> Path:
    """Create the directory tree if absent and return the root.

    Safe to call repeatedly; used on startup and at the top of each CLI command.
    """
    base = root()
    for path in (base, media_dir(), work_dir(), exports_dir()):
        path.mkdir(parents=True, exist_ok=True)
    return base
