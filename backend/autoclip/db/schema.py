"""SQLite schema and migrations.

Migrations are driven by SQLite's ``user_version`` pragma: each entry in
:data:`MIGRATIONS` moves the database forward one version. Applying them is
idempotent, so :func:`migrate` runs safely on every startup.

We use raw ``sqlite3`` rather than an ORM. The schema is a compact set of tables read
by one local process, so an ORM would add a dependency and a layer of
indirection without buying anything.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Callable

_V1 = """
CREATE TABLE sources (
    id          TEXT PRIMARY KEY,
    type        TEXT NOT NULL CHECK (type IN ('youtube', 'upload')),
    url         TEXT,
    filename    TEXT,
    path        TEXT NOT NULL,
    title       TEXT NOT NULL DEFAULT '',
    channel     TEXT,
    duration_s  REAL NOT NULL DEFAULT 0,
    width       INTEGER,
    height      INTEGER,
    fps         REAL,
    has_audio   INTEGER NOT NULL DEFAULT 1,
    has_video   INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT NOT NULL
);

CREATE TABLE jobs (
    id            TEXT PRIMARY KEY,
    source_id     TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    status        TEXT NOT NULL CHECK (status IN ('queued','running','failed','done','cancelled')),
    current_stage TEXT NOT NULL DEFAULT '',
    progress      REAL NOT NULL DEFAULT 0,
    error         TEXT,
    provider      TEXT NOT NULL DEFAULT '',
    settings_json TEXT NOT NULL DEFAULT '{}',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    started_at    TEXT,
    finished_at   TEXT
);
CREATE INDEX idx_jobs_source ON jobs(source_id);
CREATE INDEX idx_jobs_status ON jobs(status);

CREATE TABLE transcripts (
    job_id          TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
    json_path       TEXT NOT NULL,
    language        TEXT NOT NULL DEFAULT '',
    model           TEXT NOT NULL DEFAULT '',
    has_diarization INTEGER NOT NULL DEFAULT 0,
    word_count      INTEGER NOT NULL DEFAULT 0,
    source          TEXT NOT NULL DEFAULT 'whisper',
    created_at      TEXT NOT NULL
);

CREATE TABLE clips (
    id           TEXT PRIMARY KEY,
    job_id       TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    rank         INTEGER NOT NULL DEFAULT 0,
    start_s      REAL NOT NULL,
    end_s        REAL NOT NULL,
    start_word   INTEGER NOT NULL DEFAULT 0,
    end_word     INTEGER NOT NULL DEFAULT 0,
    title        TEXT NOT NULL DEFAULT '',
    hook         TEXT NOT NULL DEFAULT '',
    score        INTEGER NOT NULL DEFAULT 0,
    reason       TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'candidate'
                 CHECK (status IN ('candidate','kept','discarded','exported')),
    user_trimmed INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL
);
CREATE INDEX idx_clips_job ON clips(job_id, rank);

CREATE TABLE clip_edits (
    clip_id           TEXT PRIMARY KEY REFERENCES clips(id) ON DELETE CASCADE,
    edited_words_json TEXT,
    caption_style     TEXT NOT NULL DEFAULT 'bold_pop',
    ratio             TEXT NOT NULL DEFAULT '9:16',
    updated_at        TEXT NOT NULL
);

CREATE TABLE exports (
    id         TEXT PRIMARY KEY,
    clip_id    TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
    path       TEXT NOT NULL,
    ratio      TEXT NOT NULL DEFAULT '9:16',
    style      TEXT NOT NULL DEFAULT 'bold_pop',
    size_bytes INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX idx_exports_clip ON exports(clip_id);
"""


def _migration_v1(conn: sqlite3.Connection) -> None:
    conn.executescript(_V1)


_V2 = """
CREATE TABLE social_accounts (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL CHECK (
        platform IN ('youtube','instagram','facebook','tiktok','x','linkedin')
    ),
    name TEXT NOT NULL,
    username TEXT NOT NULL DEFAULT '',
    zernio_account_id TEXT NOT NULL UNIQUE,
    zernio_profile_id TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'unverified',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_social_accounts_platform ON social_accounts(platform, enabled);

CREATE TABLE clip_metadata (
    clip_id TEXT PRIMARY KEY REFERENCES clips(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '',
    youtube_description TEXT NOT NULL DEFAULT '',
    captions_json TEXT NOT NULL DEFAULT '{}',
    hashtags_json TEXT NOT NULL DEFAULT '[]',
    hook TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    thumbnail_keywords_json TEXT NOT NULL DEFAULT '[]',
    posting_time_category TEXT NOT NULL DEFAULT '',
    privacy_json TEXT NOT NULL DEFAULT '{}',
    approved INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE publishing_jobs (
    id TEXT PRIMARY KEY,
    clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
    export_id TEXT NOT NULL REFERENCES exports(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES social_accounts(id),
    platform TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    hashtags_json TEXT NOT NULL DEFAULT '[]',
    schedule_time TEXT,
    status TEXT NOT NULL DEFAULT 'queued',
    provider_post_id TEXT,
    error TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    published_at TEXT,
    idempotency_key TEXT NOT NULL UNIQUE,
    approved INTEGER NOT NULL DEFAULT 0,
    dry_run INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_publishing_jobs_status ON publishing_jobs(status, updated_at);
CREATE INDEX idx_publishing_jobs_clip ON publishing_jobs(clip_id, created_at);

CREATE TABLE publishing_results (
    id TEXT PRIMARY KEY,
    publishing_job_id TEXT NOT NULL REFERENCES publishing_jobs(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES social_accounts(id),
    platform TEXT NOT NULL,
    provider_post_id TEXT,
    status TEXT NOT NULL,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE account_post_history (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES social_accounts(id),
    publishing_job_id TEXT NOT NULL REFERENCES publishing_jobs(id),
    clip_id TEXT NOT NULL REFERENCES clips(id),
    export_id TEXT NOT NULL REFERENCES exports(id),
    platform TEXT NOT NULL,
    provider_post_id TEXT,
    title TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    scheduled_at TEXT,
    published_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(account_id, publishing_job_id)
);
CREATE INDEX idx_account_history_account ON account_post_history(account_id, created_at DESC);
"""


def _migration_v2(conn: sqlite3.Connection) -> None:
    conn.executescript(_V2)


_V3 = """
CREATE TABLE assistant_conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT 'New chat',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_assistant_conversations_updated
    ON assistant_conversations(updated_at DESC);

CREATE TABLE assistant_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX idx_assistant_messages_conversation
    ON assistant_messages(conversation_id, created_at ASC);
"""


def _migration_v3(conn: sqlite3.Connection) -> None:
    conn.executescript(_V3)


def _migration_v4(conn: sqlite3.Connection) -> None:
    columns = {row[1] for row in conn.execute("PRAGMA table_info(assistant_messages)")}
    if "seq" in columns:
        return
    conn.executescript(
        """
        DROP INDEX IF EXISTS idx_assistant_messages_conversation;
        ALTER TABLE assistant_messages RENAME TO assistant_messages_v3;
        CREATE TABLE assistant_messages (
            seq INTEGER PRIMARY KEY AUTOINCREMENT,
            id TEXT NOT NULL UNIQUE,
            conversation_id TEXT NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
            role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
            content TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        INSERT INTO assistant_messages(id,conversation_id,role,content,created_at)
            SELECT id,conversation_id,role,content,created_at
            FROM assistant_messages_v3 ORDER BY created_at ASC,id ASC;
        DROP TABLE assistant_messages_v3;
        CREATE INDEX idx_assistant_messages_conversation
            ON assistant_messages(conversation_id,seq ASC);
        """
    )


def _migration_v5(conn: sqlite3.Connection) -> None:
    columns = {row[1] for row in conn.execute("PRAGMA table_info(jobs)")}
    if "is_paused" not in columns:
        conn.execute("ALTER TABLE jobs ADD COLUMN is_paused INTEGER NOT NULL DEFAULT 0")


def _migration_v6(conn: sqlite3.Connection) -> None:
    columns = {row[1] for row in conn.execute("PRAGMA table_info(clip_edits)")}
    definitions = (
        ("caption_size", "TEXT NOT NULL DEFAULT 'medium'"),
        ("frame_mode", "TEXT NOT NULL DEFAULT 'crop'"),
    )
    for name, declaration in definitions:
        if name not in columns:
            conn.execute(f"ALTER TABLE clip_edits ADD COLUMN {name} {declaration}")


def _migration_v7(conn: sqlite3.Connection) -> None:
    columns = {row[1] for row in conn.execute("PRAGMA table_info(clip_edits)")}
    if "caption_scale" not in columns:
        conn.execute("ALTER TABLE clip_edits ADD COLUMN caption_scale INTEGER NOT NULL DEFAULT 60")


def _migration_v8(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS video_presets (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL COLLATE NOCASE UNIQUE,
            settings_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_video_presets_name ON video_presets(name);
        """
    )


def _migration_v9(conn: sqlite3.Connection) -> None:
    columns = {row[1] for row in conn.execute("PRAGMA table_info(clip_edits)")}
    definitions = (
        ("caption_position", "TEXT NOT NULL DEFAULT 'bottom'"),
        ("frame_scale", "INTEGER NOT NULL DEFAULT 85"),
        ("frame_background", "TEXT NOT NULL DEFAULT '#000000'"),
        ("channel_name", "TEXT NOT NULL DEFAULT ''"),
        ("channel_position", "TEXT NOT NULL DEFAULT 'top_center'"),
    )
    for name, declaration in definitions:
        if name not in columns:
            conn.execute(f"ALTER TABLE clip_edits ADD COLUMN {name} {declaration}")


def _migration_v10(conn: sqlite3.Connection) -> None:
    columns = {row[1] for row in conn.execute("PRAGMA table_info(clip_edits)")}
    for name, declaration in (
        ("caption_x", "INTEGER NOT NULL DEFAULT 50"),
        ("caption_y", "INTEGER NOT NULL DEFAULT 88"),
    ):
        if name not in columns:
            conn.execute(f"ALTER TABLE clip_edits ADD COLUMN {name} {declaration}")


def _migration_v11(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS export_quality (
            export_id TEXT PRIMARY KEY REFERENCES exports(id) ON DELETE CASCADE,
            status TEXT NOT NULL,
            report_json TEXT NOT NULL DEFAULT '{}',
            checked_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS post_analytics (
            id TEXT PRIMARY KEY,
            publishing_job_id TEXT NOT NULL REFERENCES publishing_jobs(id) ON DELETE CASCADE,
            account_id TEXT NOT NULL REFERENCES social_accounts(id),
            provider_post_id TEXT NOT NULL,
            views INTEGER,
            likes INTEGER,
            comments INTEGER,
            shares INTEGER,
            reach INTEGER,
            watch_time_seconds REAL,
            fetched_at TEXT NOT NULL,
            UNIQUE(publishing_job_id, fetched_at)
        );
        CREATE INDEX IF NOT EXISTS idx_post_analytics_job
            ON post_analytics(publishing_job_id, fetched_at DESC);
        """
    )


def _migration_v12(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS automation_runs (
            id TEXT PRIMARY KEY,
            job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
            clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
            status TEXT NOT NULL,
            detail TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            UNIQUE(job_id, clip_id)
        );
        CREATE INDEX IF NOT EXISTS idx_automation_runs_updated
            ON automation_runs(updated_at DESC);
        """
    )


def _migration_v13(conn: sqlite3.Connection) -> None:
    columns = {row[1] for row in conn.execute("PRAGMA table_info(clip_edits)")}
    if "video_filter" not in columns:
        conn.execute(
            "ALTER TABLE clip_edits ADD COLUMN video_filter TEXT NOT NULL DEFAULT 'original'"
        )


def _migration_v14(conn: sqlite3.Connection) -> None:
    columns = {row[1] for row in conn.execute("PRAGMA table_info(clip_edits)")}
    for name, declaration in (
        ("face_scale", "INTEGER NOT NULL DEFAULT 100"),
        ("face_x", "INTEGER NOT NULL DEFAULT 0"),
        ("face_y", "INTEGER NOT NULL DEFAULT 0"),
        ("game_scale", "INTEGER NOT NULL DEFAULT 100"),
        ("game_x", "INTEGER NOT NULL DEFAULT 0"),
        ("game_y", "INTEGER NOT NULL DEFAULT 0"),
    ):
        if name not in columns:
            conn.execute(f"ALTER TABLE clip_edits ADD COLUMN {name} {declaration}")


def _migration_v15(conn: sqlite3.Connection) -> None:
    """Normalize legacy 0..100 panel coordinates to the new -100..100 system.

    Legacy controls used 50 as the centered position. Convert that one legacy
    value to 0 while preserving all new already-saved signed offsets.
    """
    conn.execute(
        """
        UPDATE clip_edits
        SET face_x = 0
        WHERE face_x = 50
        """
    )
    conn.execute(
        """
        UPDATE clip_edits
        SET face_y = 0
        WHERE face_y = 50
        """
    )
    conn.execute(
        """
        UPDATE clip_edits
        SET game_x = 0
        WHERE game_x = 50
        """
    )
    conn.execute(
        """
        UPDATE clip_edits
        SET game_y = 0
        WHERE game_y = 50
        """
    )


#: Ordered migrations. Index + 1 is the resulting ``user_version``.
#: Append only — never edit a migration that has shipped.
MIGRATIONS: list[Callable[[sqlite3.Connection], None]] = [
    _migration_v1,
    _migration_v2,
    _migration_v3,
    _migration_v4,
    _migration_v5,
    _migration_v6,
    _migration_v7,
    _migration_v8,
    _migration_v9,
    _migration_v10,
    _migration_v11,
    _migration_v12,
    _migration_v13,
    _migration_v14,
    _migration_v15,
]

SCHEMA_VERSION = len(MIGRATIONS)


def migrate(conn: sqlite3.Connection) -> int:
    """Apply any outstanding migrations. Returns the resulting schema version."""
    current: int = conn.execute("PRAGMA user_version").fetchone()[0]

    if current > SCHEMA_VERSION:
        raise RuntimeError(
            f"Database schema version {current} is newer than this StomstunnerStudio "
            f"build supports ({SCHEMA_VERSION}). Upgrade StomstunnerStudio."
        )

    for version in range(current, SCHEMA_VERSION):
        migration = MIGRATIONS[version]
        with conn:
            migration(conn)
            # PRAGMA doesn't accept bound parameters; version is loop-controlled.
            conn.execute(f"PRAGMA user_version = {version + 1}")

    return SCHEMA_VERSION
