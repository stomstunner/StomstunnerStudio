"""CRUD operations over the StomstunnerStudio database.

Every function opens its own transaction via :func:`autoclip.db.connection`,
so callers don't manage commits. Functions are synchronous; async callers should
wrap them in ``asyncio.to_thread``.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from sqlite3 import Connection
from typing import Any

from . import connection
from .models import (
    MANUAL_CLIP_REASON,
    Clip,
    ClipEdit,
    ClipStatus,
    Export,
    Job,
    JobStatus,
    Source,
    Transcript,
    new_id,
    utcnow,
)

# --------------------------------------------------------------------------
# Sources
# --------------------------------------------------------------------------


def create_source(source: Source) -> Source:
    with connection() as conn:
        conn.execute(
            """
            INSERT INTO sources (id, type, url, filename, path, title, channel,
                                 duration_s, width, height, fps, has_audio,
                                 has_video, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                source.id,
                source.type,
                source.url,
                source.filename,
                source.path,
                source.title,
                source.channel,
                source.duration_s,
                source.width,
                source.height,
                source.fps,
                int(source.has_audio),
                int(source.has_video),
                source.created_at,
            ),
        )
    return source


def get_source(source_id: str) -> Source | None:
    with connection() as conn:
        row = conn.execute("SELECT * FROM sources WHERE id = ?", (source_id,)).fetchone()
    return Source.from_row(row) if row else None


def list_sources(limit: int = 50) -> list[Source]:
    with connection() as conn:
        rows = conn.execute(
            "SELECT * FROM sources ORDER BY created_at DESC LIMIT ?", (limit,)
        ).fetchall()
    return [Source.from_row(r) for r in rows]


def delete_audio_source(source_id: str) -> str | None:
    """Delete an unused audio-only source record and return its local path."""
    with connection() as conn:
        row = conn.execute(
            "SELECT path, has_video FROM sources WHERE id = ?", (source_id,)
        ).fetchone()
        if row is None:
            return None
        if bool(row["has_video"]):
            raise ValueError("Only audio-only imported tracks can be removed here.")
        in_use = conn.execute(
            "SELECT 1 FROM jobs WHERE source_id = ? LIMIT 1", (source_id,)
        ).fetchone()
        if in_use:
            raise ValueError(
                "This source is a job's video input. Delete the job to remove it safely."
            )
        for job in conn.execute("SELECT id, settings_json FROM jobs").fetchall():
            settings = json.loads(job["settings_json"] or "{}")
            if settings.get("background_music_source_id") == source_id:
                settings.pop("background_music_source_id", None)
                settings["music_enabled"] = False
                conn.execute(
                    "UPDATE jobs SET settings_json = ? WHERE id = ?",
                    (json.dumps(settings), job["id"]),
                )
        conn.execute("DELETE FROM sources WHERE id = ?", (source_id,))
    return str(row["path"])


# --------------------------------------------------------------------------
# Jobs
# --------------------------------------------------------------------------


def create_job(job: Job) -> Job:
    with connection() as conn:
        conn.execute(
            """
            INSERT INTO jobs (id, source_id, status, current_stage, progress, error,
                              provider, settings_json, created_at, updated_at,
                              started_at, finished_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                job.id,
                job.source_id,
                job.status,
                job.current_stage,
                job.progress,
                job.error,
                job.provider,
                json.dumps(job.settings),
                job.created_at,
                job.updated_at,
                job.started_at,
                job.finished_at,
            ),
        )
    return job


def get_job(job_id: str) -> Job | None:
    with connection() as conn:
        row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
    return Job.from_row(row) if row else None


def list_jobs(limit: int = 50, status: JobStatus | None = None) -> list[Job]:
    query = "SELECT * FROM jobs"
    params: list[Any] = []
    if status:
        if status == "paused":
            query += " WHERE status = 'queued' AND is_paused = 1"
        else:
            query += " WHERE status = ? AND is_paused = 0"
            params.append(status)
    query += " ORDER BY created_at DESC LIMIT ?"
    params.append(limit)

    with connection() as conn:
        rows = conn.execute(query, params).fetchall()
    return [Job.from_row(r) for r in rows]


class _Unset:
    """Sentinel distinguishing "leave this alone" from "set this to NULL".

    Without it, nullable columns can only ever be written, never cleared — a
    retried job would keep displaying the error message from its failed run.
    """

    def __repr__(self) -> str:  # pragma: no cover - debugging aid
        return "UNSET"


UNSET = _Unset()


def update_job(
    job_id: str,
    *,
    status: JobStatus | None = None,
    current_stage: str | None = None,
    progress: float | None = None,
    error: str | None | _Unset = UNSET,
    started_at: str | None | _Unset = UNSET,
    finished_at: str | None | _Unset = UNSET,
) -> None:
    """Patch the supplied fields. Omitted fields are left untouched.

    Nullable fields take :data:`UNSET` as their default, so passing ``None``
    explicitly clears them.

    ``updated_at`` is always refreshed so the UI can detect staleness.
    """
    fields: dict[str, Any] = {"updated_at": utcnow()}
    if status is not None:
        if status == "paused":
            fields["status"] = "queued"
            fields["is_paused"] = 1
        else:
            fields["status"] = status
            fields["is_paused"] = 0
    for name, value in (("current_stage", current_stage), ("progress", progress)):
        if value is not None:
            fields[name] = value

    for name, value in (
        ("error", error),
        ("started_at", started_at),
        ("finished_at", finished_at),
    ):
        if not isinstance(value, _Unset):
            fields[name] = value

    assignments = ", ".join(f"{name} = ?" for name in fields)
    with connection() as conn:
        conn.execute(
            f"UPDATE jobs SET {assignments} WHERE id = ?",
            (*fields.values(), job_id),
        )


def next_queued_job() -> Job | None:
    """Return the oldest queued job — the FIFO the worker pulls from."""
    with connection() as conn:
        row = conn.execute(
            "SELECT * FROM jobs WHERE status = 'queued' AND is_paused = 0 "
            "ORDER BY created_at ASC LIMIT 1"
        ).fetchone()
    return Job.from_row(row) if row else None


def delete_job(job_id: str) -> tuple[list[str], str | None] | None:
    """Delete a job and its local records, returning export and source paths."""
    with connection() as conn:
        job = conn.execute("SELECT source_id FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if job is None:
            return None
        export_paths = [
            row[0]
            for row in conn.execute(
                "SELECT e.path FROM exports e JOIN clips c ON c.id=e.clip_id WHERE c.job_id = ?",
                (job_id,),
            ).fetchall()
        ]
        clip_ids = [
            row[0] for row in conn.execute("SELECT id FROM clips WHERE job_id = ?", (job_id,))
        ]
        if clip_ids:
            placeholders = ",".join("?" for _ in clip_ids)
            conn.execute(
                f"DELETE FROM account_post_history WHERE clip_id IN ({placeholders})",
                clip_ids,
            )
        conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
        source = conn.execute(
            "SELECT path FROM sources WHERE id = ? AND NOT EXISTS "
            "(SELECT 1 FROM jobs WHERE source_id = ?)",
            (job[0], job[0]),
        ).fetchone()
        source_path = source[0] if source else None
        if source:
            conn.execute("DELETE FROM sources WHERE id = ?", (job[0],))
    return export_paths, source_path


# --------------------------------------------------------------------------
# Transcripts
# --------------------------------------------------------------------------


def upsert_transcript(transcript: Transcript) -> Transcript:
    with connection() as conn:
        conn.execute(
            """
            INSERT INTO transcripts (job_id, json_path, language, model,
                                     has_diarization, word_count, source, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(job_id) DO UPDATE SET
                json_path = excluded.json_path,
                language = excluded.language,
                model = excluded.model,
                has_diarization = excluded.has_diarization,
                word_count = excluded.word_count,
                source = excluded.source
            """,
            (
                transcript.job_id,
                transcript.json_path,
                transcript.language,
                transcript.model,
                int(transcript.has_diarization),
                transcript.word_count,
                transcript.source,
                transcript.created_at,
            ),
        )
    return transcript


def get_transcript(job_id: str) -> Transcript | None:
    with connection() as conn:
        row = conn.execute("SELECT * FROM transcripts WHERE job_id = ?", (job_id,)).fetchone()
    return Transcript.from_row(row) if row else None


# --------------------------------------------------------------------------
# Clips
# --------------------------------------------------------------------------


def replace_clips(job_id: str, clips: list[Clip]) -> list[Clip]:
    """Swap in a fresh set of clips for a job.

    Used when highlight detection reruns — a retry should not leave the previous
    run's candidates behind.
    """
    with connection() as conn:
        conn.execute("DELETE FROM clips WHERE job_id = ?", (job_id,))
        _insert_clips(conn, clips)
    return clips


def replace_detected_clips(job_id: str, clips: list[Clip]) -> list[Clip]:
    """Replace AI candidates while preserving manually created clip records."""
    with connection() as conn:
        manual_rows = conn.execute(
            "SELECT id FROM clips WHERE job_id = ? AND reason = ? ORDER BY rank",
            (job_id, MANUAL_CLIP_REASON),
        ).fetchall()
        manual_ids = [row["id"] for row in manual_rows]
        for index, clip_id in enumerate(manual_ids, start=1):
            conn.execute("UPDATE clips SET rank = ? WHERE id = ?", (-index, clip_id))

        conn.execute(
            "DELETE FROM clips WHERE job_id = ? AND reason != ?",
            (job_id, MANUAL_CLIP_REASON),
        )
        _insert_clips(conn, clips)

        for index, clip_id in enumerate(manual_ids, start=1):
            conn.execute(
                "UPDATE clips SET rank = ? WHERE id = ?",
                (len(clips) + index, clip_id),
            )
    return clips


def _insert_clips(conn: Connection, clips: list[Clip]) -> None:
    conn.executemany(
        """
        INSERT INTO clips (id, job_id, rank, start_s, end_s, start_word, end_word,
                           title, hook, score, reason, status, user_trimmed, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                clip.id,
                clip.job_id,
                clip.rank,
                clip.start_s,
                clip.end_s,
                clip.start_word,
                clip.end_word,
                clip.title,
                clip.hook,
                clip.score,
                clip.reason,
                clip.status,
                int(clip.user_trimmed),
                clip.created_at,
            )
            for clip in clips
        ],
    )


def create_clip(clip: Clip) -> Clip:
    """Insert one clip without disturbing any existing clips for the job."""
    with connection() as conn:
        _insert_clips(conn, [clip])
    return clip


def get_clip(clip_id: str) -> Clip | None:
    with connection() as conn:
        row = conn.execute("SELECT * FROM clips WHERE id = ?", (clip_id,)).fetchone()
    return Clip.from_row(row) if row else None


def list_clips(job_id: str) -> list[Clip]:
    with connection() as conn:
        rows = conn.execute(
            "SELECT * FROM clips WHERE job_id = ? ORDER BY rank ASC", (job_id,)
        ).fetchall()
    return [Clip.from_row(r) for r in rows]


def update_clip(
    clip_id: str,
    *,
    start_s: float | None = None,
    end_s: float | None = None,
    start_word: int | None = None,
    end_word: int | None = None,
    title: str | None = None,
    status: ClipStatus | None = None,
    user_trimmed: bool | None = None,
) -> None:
    fields: dict[str, Any] = {}
    for name, value in (
        ("start_s", start_s),
        ("end_s", end_s),
        ("start_word", start_word),
        ("end_word", end_word),
        ("title", title),
        ("status", status),
    ):
        if value is not None:
            fields[name] = value
    if user_trimmed is not None:
        fields["user_trimmed"] = int(user_trimmed)

    if not fields:
        return

    assignments = ", ".join(f"{name} = ?" for name in fields)
    with connection() as conn:
        conn.execute(
            f"UPDATE clips SET {assignments} WHERE id = ?",
            (*fields.values(), clip_id),
        )


# --------------------------------------------------------------------------
# Clip edits
# --------------------------------------------------------------------------


def upsert_clip_edit(edit: ClipEdit) -> ClipEdit:
    with connection() as conn:
        conn.execute(
            """
            INSERT INTO clip_edits (
                clip_id, edited_words_json, caption_style, ratio,
                caption_size, frame_mode, caption_scale, caption_position,
                caption_x, caption_y, frame_scale, face_scale, face_x, face_y,
                game_scale, game_x, game_y, frame_background, video_filter,
                channel_name, channel_position, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(clip_id) DO UPDATE SET
                edited_words_json = excluded.edited_words_json,
                caption_style = excluded.caption_style,
                ratio = excluded.ratio,
                caption_size = excluded.caption_size,
                frame_mode = excluded.frame_mode,
                caption_scale = excluded.caption_scale,
                caption_position = excluded.caption_position,
                caption_x = excluded.caption_x,
                caption_y = excluded.caption_y,
                frame_scale = excluded.frame_scale,
                face_scale = excluded.face_scale,
                face_x = excluded.face_x,
                face_y = excluded.face_y,
                game_scale = excluded.game_scale,
                game_x = excluded.game_x,
                game_y = excluded.game_y,
                frame_background = excluded.frame_background,
                video_filter = excluded.video_filter,
                channel_name = excluded.channel_name,
                channel_position = excluded.channel_position,
                updated_at = excluded.updated_at
            """,
            (
                edit.clip_id,
                json.dumps(edit.edited_words) if edit.edited_words is not None else None,
                edit.caption_style,
                edit.ratio,
                edit.caption_size,
                edit.frame_mode,
                edit.caption_scale,
                edit.caption_position,
                edit.caption_x,
                edit.caption_y,
                edit.frame_scale,
                edit.face_scale,
                edit.face_x,
                edit.face_y,
                edit.game_scale,
                edit.game_x,
                edit.game_y,
                edit.frame_background,
                edit.video_filter,
                edit.channel_name,
                edit.channel_position,
                utcnow(),
            ),
        )
    return edit


def get_clip_edit(clip_id: str) -> ClipEdit | None:
    with connection() as conn:
        row = conn.execute("SELECT * FROM clip_edits WHERE clip_id = ?", (clip_id,)).fetchone()
    return ClipEdit.from_row(row) if row else None


def list_video_presets() -> list[dict[str, Any]]:
    with connection() as conn:
        rows = conn.execute("SELECT * FROM video_presets ORDER BY name COLLATE NOCASE").fetchall()
    return [
        {
            "id": row["id"],
            "name": row["name"],
            "settings": json.loads(row["settings_json"]),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }
        for row in rows
    ]


def create_video_preset(preset_id: str, name: str, settings: dict[str, Any]) -> dict[str, Any]:
    now = utcnow()
    with connection() as conn:
        conn.execute(
            "INSERT INTO video_presets "
            "(id, name, settings_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            (preset_id, name.strip(), json.dumps(settings), now, now),
        )
    return {
        "id": preset_id,
        "name": name.strip(),
        "settings": settings,
        "created_at": now,
        "updated_at": now,
    }


def delete_video_preset(preset_id: str) -> bool:
    with connection() as conn:
        cursor = conn.execute("DELETE FROM video_presets WHERE id = ?", (preset_id,))
    return cursor.rowcount > 0


# --------------------------------------------------------------------------
# Exports
# --------------------------------------------------------------------------


def create_export(export: Export) -> Export:
    with connection() as conn:
        conn.execute(
            """
            INSERT INTO exports (id, clip_id, path, ratio, style, size_bytes, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                export.id,
                export.clip_id,
                export.path,
                export.ratio,
                export.style,
                export.size_bytes,
                export.created_at,
            ),
        )
    return export


def get_export(export_id: str) -> Export | None:
    with connection() as conn:
        row = conn.execute("SELECT * FROM exports WHERE id = ?", (export_id,)).fetchone()
    return Export.from_row(row) if row else None


def list_exports(clip_id: str) -> list[Export]:
    with connection() as conn:
        rows = conn.execute(
            "SELECT * FROM exports WHERE clip_id = ? ORDER BY created_at DESC", (clip_id,)
        ).fetchall()
    return [Export.from_row(r) for r in rows]


def delete_export(export_id: str) -> str | None:
    """Remove an export row only when no publishing/history record refers to it."""
    with connection() as conn:
        row = conn.execute("SELECT path FROM exports WHERE id = ?", (export_id,)).fetchone()
        if row is None:
            return None
        referenced = conn.execute(
            "SELECT 1 FROM publishing_jobs WHERE export_id = ? "
            "UNION ALL SELECT 1 FROM account_post_history WHERE export_id = ? LIMIT 1",
            (export_id, export_id),
        ).fetchone()
        if referenced:
            raise ValueError(
                "This export is referenced by publishing history and cannot be deleted."
            )
        conn.execute("DELETE FROM exports WHERE id = ?", (export_id,))
    return str(row["path"])


def save_export_quality(export_id: str, report: dict[str, Any]) -> None:
    with connection() as conn:
        conn.execute(
            "INSERT INTO export_quality(export_id,status,report_json,checked_at) VALUES(?,?,?,?) "
            "ON CONFLICT(export_id) DO UPDATE SET status=excluded.status,"
            "report_json=excluded.report_json,checked_at=excluded.checked_at",
            (export_id, report.get("status", "review"), json.dumps(report), utcnow()),
        )


def get_export_quality(export_id: str) -> dict[str, Any] | None:
    with connection() as conn:
        row = conn.execute(
            "SELECT * FROM export_quality WHERE export_id=?", (export_id,)
        ).fetchone()
    if not row:
        return None
    return {
        "export_id": row["export_id"],
        "checked_at": row["checked_at"],
        **json.loads(row["report_json"]),
    }


def save_post_analytics(
    job_id: str, account_id: str, post_id: str, metrics: dict[str, Any]
) -> None:
    now = utcnow()
    with connection() as conn:
        conn.execute(
            "INSERT INTO post_analytics(id,publishing_job_id,account_id,provider_post_id,"
            "views,likes,"
            "comments,shares,reach,watch_time_seconds,fetched_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) "
            "ON CONFLICT(publishing_job_id,fetched_at) DO UPDATE SET views=excluded.views,"
            "likes=excluded.likes,comments=excluded.comments,shares=excluded.shares,"
            "reach=excluded.reach,watch_time_seconds=excluded.watch_time_seconds",
            (
                new_id(),
                job_id,
                account_id,
                post_id,
                metrics.get("views"),
                metrics.get("likes"),
                metrics.get("comments"),
                metrics.get("shares"),
                metrics.get("reach"),
                metrics.get("watch_time_seconds"),
                now,
            ),
        )


def list_post_analytics(limit: int = 500) -> list[dict[str, Any]]:
    with connection() as conn:
        rows = conn.execute(
            "SELECT p.*,a.name AS account_name,a.platform,j.title,j.clip_id "
            "FROM post_analytics p JOIN social_accounts a ON a.id=p.account_id "
            "JOIN publishing_jobs j ON j.id=p.publishing_job_id "
            "ORDER BY p.fetched_at DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [dict(row) for row in rows]


def save_automation_run(job_id: str, clip_id: str, status: str, detail: str = "") -> None:
    with connection() as conn:
        conn.execute(
            "INSERT INTO automation_runs(id,job_id,clip_id,status,detail,updated_at) "
            "VALUES(?,?,?,?,?,?) ON CONFLICT(job_id,clip_id) DO UPDATE SET "
            "status=excluded.status,detail=excluded.detail,updated_at=excluded.updated_at",
            (new_id(), job_id, clip_id, status, detail[:1000], utcnow()),
        )


def list_automation_runs(limit: int = 100) -> list[dict[str, Any]]:
    with connection() as conn:
        rows = conn.execute(
            "SELECT r.*,c.title,j.status AS job_status FROM automation_runs r "
            "JOIN clips c ON c.id=r.clip_id JOIN jobs j ON j.id=r.job_id "
            "ORDER BY r.updated_at DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [dict(row) for row in rows]


# --------------------------------------------------------------------------
# Publishing
# --------------------------------------------------------------------------


def _dict(row) -> dict[str, Any] | None:
    return dict(row) if row else None


def list_social_accounts() -> list[dict[str, Any]]:
    with connection() as conn:
        rows = conn.execute("SELECT * FROM social_accounts ORDER BY platform, name").fetchall()
    return [dict(row) for row in rows]


def get_social_account(account_id: str) -> dict[str, Any] | None:
    with connection() as conn:
        row = conn.execute("SELECT * FROM social_accounts WHERE id=?", (account_id,)).fetchone()
    return _dict(row)


def get_social_account_by_remote_id(remote_id: str) -> dict[str, Any] | None:
    with connection() as conn:
        row = conn.execute(
            "SELECT * FROM social_accounts WHERE zernio_account_id=?", (remote_id,)
        ).fetchone()
    return _dict(row)


def save_social_account(account: dict[str, Any]) -> dict[str, Any]:
    with connection() as conn:
        conn.execute(
            """INSERT INTO social_accounts
               (id,platform,name,username,zernio_account_id,zernio_profile_id,enabled,status,
                created_at,updated_at)
               VALUES (:id,:platform,:name,:username,:zernio_account_id,:zernio_profile_id,
                :enabled,:status,:created_at,:updated_at)
               ON CONFLICT(id) DO UPDATE SET platform=excluded.platform,name=excluded.name,
               username=excluded.username,zernio_account_id=excluded.zernio_account_id,
               zernio_profile_id=excluded.zernio_profile_id,enabled=excluded.enabled,
               status=excluded.status,updated_at=excluded.updated_at""",
            account,
        )
    return account


def update_social_account(account_id: str, **fields: Any) -> None:
    allowed = {"name", "username", "zernio_profile_id", "enabled", "status"}
    fields = {key: value for key, value in fields.items() if key in allowed}
    fields["updated_at"] = utcnow()
    assignments = ",".join(f"{key}=?" for key in fields)
    with connection() as conn:
        conn.execute(
            f"UPDATE social_accounts SET {assignments} WHERE id=?",
            (*fields.values(), account_id),
        )


def delete_social_account(account_id: str) -> None:
    with connection() as conn:
        conn.execute("DELETE FROM social_accounts WHERE id=?", (account_id,))


def get_clip_metadata(clip_id: str) -> dict[str, Any] | None:
    with connection() as conn:
        row = conn.execute("SELECT * FROM clip_metadata WHERE clip_id=?", (clip_id,)).fetchone()
    data = _dict(row)
    if data:
        for field, key in (
            ("captions_json", "captions"),
            ("hashtags_json", "hashtags"),
            ("thumbnail_keywords_json", "thumbnail_keywords"),
            ("privacy_json", "privacy"),
        ):
            data[key] = json.loads(data.pop(field))
    return data


def save_clip_metadata(metadata: dict[str, Any]) -> dict[str, Any]:
    now = utcnow()
    with connection() as conn:
        conn.execute(
            """INSERT INTO clip_metadata
               (clip_id,title,youtube_description,captions_json,hashtags_json,hook,category,
                thumbnail_keywords_json,posting_time_category,privacy_json,approved,updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
               ON CONFLICT(clip_id) DO UPDATE SET title=excluded.title,
               youtube_description=excluded.youtube_description,captions_json=excluded.captions_json,
               hashtags_json=excluded.hashtags_json,hook=excluded.hook,category=excluded.category,
               thumbnail_keywords_json=excluded.thumbnail_keywords_json,
               posting_time_category=excluded.posting_time_category,privacy_json=excluded.privacy_json,
               approved=excluded.approved,updated_at=excluded.updated_at""",
            (
                metadata["clip_id"],
                metadata.get("title", ""),
                metadata.get("youtube_description", ""),
                json.dumps(metadata.get("captions", {})),
                json.dumps(metadata.get("hashtags", [])),
                metadata.get("hook", ""),
                metadata.get("category", ""),
                json.dumps(metadata.get("thumbnail_keywords", [])),
                metadata.get("posting_time_category", ""),
                json.dumps(metadata.get("privacy", {})),
                int(metadata.get("approved", False)),
                now,
            ),
        )
    return get_clip_metadata(metadata["clip_id"]) or metadata


def create_publishing_job(job: dict[str, Any]) -> dict[str, Any]:
    with connection() as conn:
        conn.execute(
            """INSERT INTO publishing_jobs
               (id,clip_id,export_id,account_id,platform,title,description,hashtags_json,schedule_time,
                status,provider_post_id,error,retry_count,created_at,updated_at,published_at,
                idempotency_key,approved,dry_run)
               VALUES (:id,:clip_id,:export_id,:account_id,:platform,:title,:description,
                :hashtags_json,:schedule_time,:status,:provider_post_id,:error,:retry_count,
                :created_at,:updated_at,
                :published_at,:idempotency_key,:approved,:dry_run)""",
            job,
        )
        conn.execute(
            """INSERT INTO publishing_results
               (id,publishing_job_id,account_id,platform,provider_post_id,status,error,created_at,updated_at)
               VALUES (?,?,?,?,?,?,?,?,?)""",
            (
                new_id(),
                job["id"],
                job["account_id"],
                job["platform"],
                job.get("provider_post_id"),
                job["status"],
                job.get("error"),
                job["created_at"],
                job["updated_at"],
            ),
        )
        conn.execute(
            """INSERT INTO account_post_history
               (id,account_id,publishing_job_id,clip_id,export_id,platform,provider_post_id,title,
                status,scheduled_at,published_at,created_at,updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                new_id(),
                job["account_id"],
                job["id"],
                job["clip_id"],
                job["export_id"],
                job["platform"],
                job.get("provider_post_id"),
                job["title"],
                job["status"],
                job.get("schedule_time"),
                job.get("published_at"),
                job["created_at"],
                job["updated_at"],
            ),
        )
    return job


def update_publishing_job(job_id: str, **fields: Any) -> None:
    allowed = {"status", "provider_post_id", "error", "retry_count", "published_at"}
    fields = {key: value for key, value in fields.items() if key in allowed}
    fields["updated_at"] = utcnow()
    assignments = ",".join(f"{key}=?" for key in fields)
    with connection() as conn:
        conn.execute(
            f"UPDATE publishing_jobs SET {assignments} WHERE id=?", (*fields.values(), job_id)
        )
        row = conn.execute("SELECT * FROM publishing_jobs WHERE id=?", (job_id,)).fetchone()
        if row:
            conn.execute(
                "UPDATE publishing_results SET status=?,provider_post_id=?,error=?,updated_at=? "
                "WHERE publishing_job_id=?",
                (row["status"], row["provider_post_id"], row["error"], row["updated_at"], job_id),
            )
            conn.execute(
                "UPDATE account_post_history SET status=?,provider_post_id=?,published_at=?,"
                "updated_at=? "
                "WHERE publishing_job_id=?",
                (
                    row["status"],
                    row["provider_post_id"],
                    row["published_at"],
                    row["updated_at"],
                    job_id,
                ),
            )


def list_publishing_jobs(limit: int = 100, account_id: str | None = None) -> list[dict[str, Any]]:
    query = (
        "SELECT j.*, a.name AS account_name, a.username AS account_username "
        "FROM publishing_jobs j JOIN social_accounts a ON a.id=j.account_id"
    )
    args: list[Any] = []
    if account_id:
        query += " WHERE j.account_id=?"
        args.append(account_id)
    query += " ORDER BY j.created_at DESC LIMIT ?"
    args.append(limit)
    with connection() as conn:
        rows = conn.execute(query, args).fetchall()
    result = [dict(row) for row in rows]
    for row in result:
        row["hashtags"] = json.loads(row.pop("hashtags_json"))
        row["approved"] = bool(row["approved"])
        row["dry_run"] = bool(row["dry_run"])
    return result


def get_publishing_job(job_id: str) -> dict[str, Any] | None:
    return next((row for row in list_publishing_jobs(1000) if row["id"] == job_id), None)


def list_account_post_history(account_id: str) -> list[dict[str, Any]]:
    with connection() as conn:
        rows = conn.execute(
            "SELECT * FROM account_post_history WHERE account_id=? "
            "ORDER BY created_at DESC LIMIT 100",
            (account_id,),
        ).fetchall()
    return [dict(row) for row in rows]


# --------------------------------------------------------------------------
# App assistant chat history
# --------------------------------------------------------------------------


def create_assistant_conversation(conversation_id: str, title: str) -> dict[str, Any]:
    now = datetime.now(UTC).isoformat(timespec="microseconds")
    with connection() as conn:
        conn.execute(
            "INSERT INTO assistant_conversations (id,title,created_at,updated_at) VALUES (?,?,?,?)",
            (conversation_id, title, now, now),
        )
        row = conn.execute(
            "SELECT * FROM assistant_conversations WHERE id=?", (conversation_id,)
        ).fetchone()
    return dict(row)


def list_assistant_conversations() -> list[dict[str, Any]]:
    with connection() as conn:
        rows = conn.execute(
            "SELECT * FROM assistant_conversations ORDER BY updated_at DESC"
        ).fetchall()
    return [dict(row) for row in rows]


def get_assistant_conversation(conversation_id: str) -> dict[str, Any] | None:
    with connection() as conn:
        row = conn.execute(
            "SELECT * FROM assistant_conversations WHERE id=?", (conversation_id,)
        ).fetchone()
    return dict(row) if row else None


def add_assistant_message(
    conversation_id: str, role: str, content: str, message_id: str
) -> dict[str, Any]:
    now = datetime.now(UTC).isoformat(timespec="microseconds")
    with connection() as conn:
        conn.execute(
            "INSERT INTO assistant_messages (id,conversation_id,role,content,created_at) "
            "VALUES (?,?,?,?,?)",
            (message_id, conversation_id, role, content, now),
        )
        conn.execute(
            "UPDATE assistant_conversations SET updated_at=? WHERE id=?",
            (now, conversation_id),
        )
        row = conn.execute("SELECT * FROM assistant_messages WHERE id=?", (message_id,)).fetchone()
    return dict(row)


def list_assistant_messages(conversation_id: str) -> list[dict[str, Any]]:
    with connection() as conn:
        rows = conn.execute(
            "SELECT * FROM assistant_messages WHERE conversation_id=? ORDER BY seq ASC",
            (conversation_id,),
        ).fetchall()
    return [dict(row) for row in rows]


def delete_assistant_conversation(conversation_id: str) -> None:
    with connection() as conn:
        conn.execute("DELETE FROM assistant_conversations WHERE id=?", (conversation_id,))
