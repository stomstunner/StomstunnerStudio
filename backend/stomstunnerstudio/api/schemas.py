"""Pydantic request and response models for the REST API.

Kept separate from the dataclasses in ``db.models``: those mirror SQLite rows,
these are the wire contract. Splitting them means a schema change doesn't
silently reshape the API, and the API can expose derived fields (durations,
export URLs) that don't belong in storage.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from ..db import models

VideoFilterKey = Literal[
    "original",
    "gaming_pop",
    "cinematic",
    "romantic_warm",
    "crisp_hd",
    "pro_clean",
    "neon",
    "vintage_film",
    "moody",
    "golden_hour",
    "mono_drama",
    "blue_steel",
    "crimson_arena",
    "teal_orange",
    "night_ops",
    "esports_hdr",
    "high_voltage",
]


class SourceOut(BaseModel):
    id: str
    type: str
    title: str
    url: str | None = None
    filename: str | None = None
    channel: str | None = None
    duration_s: float
    width: int | None = None
    height: int | None = None
    fps: float | None = None
    has_audio: bool
    has_video: bool
    created_at: str

    @classmethod
    def of(cls, source: models.Source) -> SourceOut:
        # Built field by field rather than from vars(): the row carries an
        # absolute filesystem path that has no business leaving the process.
        return cls(
            id=source.id,
            type=source.type,
            title=source.title,
            url=source.url,
            filename=source.filename,
            channel=source.channel,
            duration_s=source.duration_s,
            width=source.width,
            height=source.height,
            fps=source.fps,
            has_audio=source.has_audio,
            has_video=source.has_video,
            created_at=source.created_at,
        )


class YouTubeIngestIn(BaseModel):
    url: str
    cookies_from_browser: str | None = None
    live_rights_confirmed: bool = False
    ingest_id: str | None = None
    audio_only: bool = False


class JobSettingsIn(BaseModel):
    """Per-job overrides. Anything omitted falls back to saved settings."""

    provider: str | None = None
    whisper_model: str | None = None
    language: str | None = None
    diarization: bool | None = None
    min_duration_s: float | None = Field(default=None, gt=0)
    max_duration_s: float | None = Field(default=None, gt=0)
    max_clips: int | None = Field(default=None, ge=1, le=50)
    caption_style: str | None = None
    ratio: Literal["9:16", "1:1", "16:9"] | None = None
    caption_scale: int | None = Field(default=None, ge=25, le=110)
    caption_position: (
        Literal[
            "top_left",
            "top_center",
            "top_right",
            "center_left",
            "center",
            "center_right",
            "bottom_left",
            "bottom_center",
            "bottom_right",
            "top",
            "center",
            "bottom",
        ]
        | None
    ) = None
    caption_x: int | None = Field(default=None, ge=0, le=100)
    caption_y: int | None = Field(default=None, ge=0, le=100)
    frame_mode: (
        Literal["crop", "fit", "blur_background", "solid_background", "gameplay", "podcast_split"]
        | None
    ) = None
    frame_scale: int | None = Field(default=None, ge=50, le=400)
    face_scale: int | None = Field(default=None, ge=50, le=400)
    face_x: int | None = Field(default=None, ge=-100, le=100)
    face_y: int | None = Field(default=None, ge=-100, le=100)
    game_scale: int | None = Field(default=None, ge=50, le=400)
    game_x: int | None = Field(default=None, ge=-100, le=100)
    game_y: int | None = Field(default=None, ge=-100, le=100)
    face_scale: int | None = Field(default=None, ge=50, le=400)
    face_x: int | None = Field(default=None, ge=-100, le=100)
    face_y: int | None = Field(default=None, ge=-100, le=100)
    game_scale: int | None = Field(default=None, ge=50, le=400)
    game_x: int | None = Field(default=None, ge=-100, le=100)
    game_y: int | None = Field(default=None, ge=-100, le=100)
    frame_background: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    video_filter: VideoFilterKey | None = None
    channel_name: str | None = Field(default=None, max_length=64)
    channel_position: Literal["top_left", "top_center", "top_right"] | None = None
    background_music_source_id: str | None = None
    music_enabled: bool | None = None
    music_volume: int | None = Field(default=None, ge=0, le=100)
    source_audio_volume: int | None = Field(default=None, ge=0, le=150)
    music_auto_pick: bool | None = None
    moment_source: Literal["combined", "audio", "chat", "ai"] | None = None
    lead_in_s: float | None = Field(default=None, ge=0, le=30)
    layout: Literal["fill", "fit"] | None = None
    quality: Literal["full-hd", "4k"] | None = None


class JobCreateIn(BaseModel):
    source_id: str
    settings: JobSettingsIn = Field(default_factory=JobSettingsIn)


class JobOut(BaseModel):
    id: str
    source_id: str
    status: str
    current_stage: str
    progress: float
    error: str | None = None
    provider: str
    created_at: str
    updated_at: str
    started_at: str | None = None
    finished_at: str | None = None
    source: SourceOut | None = None
    audio_settings: dict[str, Any] = Field(default_factory=dict)

    @classmethod
    def of(cls, job: models.Job, source: models.Source | None = None) -> JobOut:
        return cls(
            id=job.id,
            source_id=job.source_id,
            status=job.status,
            current_stage=job.current_stage,
            progress=job.progress,
            error=job.error,
            provider=job.provider,
            created_at=job.created_at,
            updated_at=job.updated_at,
            started_at=job.started_at,
            finished_at=job.finished_at,
            source=SourceOut.of(source) if source else None,
            audio_settings={
                key: value
                for key, value in (job.settings.get("export") or {}).items()
                if key
                in {
                    "music_enabled",
                    "background_music_source_id",
                    "music_volume",
                    "source_audio_volume",
                    "music_auto_pick",
                }
            },
        )


class WordOut(BaseModel):
    text: str
    start: float
    end: float
    speaker: str | None = None


class ExportOut(BaseModel):
    id: str
    clip_id: str
    ratio: str
    style: str
    size_bytes: int
    created_at: str
    download_url: str

    @classmethod
    def of(cls, export: models.Export) -> ExportOut:
        return cls(
            id=export.id,
            clip_id=export.clip_id,
            ratio=export.ratio,
            style=export.style,
            size_bytes=export.size_bytes,
            created_at=export.created_at,
            download_url=f"/api/exports/{export.id}/download",
        )


class ClipOut(BaseModel):
    id: str
    job_id: str
    rank: int
    start_s: float
    end_s: float
    duration_s: float
    start_word: int
    end_word: int
    title: str
    hook: str
    score: int
    reason: str
    status: str
    user_trimmed: bool
    caption_style: str = "bold_pop"
    ratio: str = "9:16"
    caption_scale: int = 60
    caption_position: str = "bottom_center"
    caption_x: int = 50
    caption_y: int = 88
    frame_mode: str = "crop"
    frame_scale: int = 85
    face_scale: int = 100
    face_x: int = 0
    face_y: int = 0
    game_scale: int = 100
    game_x: int = 0
    game_y: int = 0
    frame_background: str = "#000000"
    video_filter: str = "original"
    channel_name: str = ""
    channel_position: str = "top_center"
    exports: list[ExportOut] = Field(default_factory=list)
    metadata: dict[str, Any] | None = None

    @classmethod
    def of(
        cls,
        clip: models.Clip,
        *,
        edit: models.ClipEdit | None = None,
        exports: list[models.Export] | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> ClipOut:
        return cls(
            id=clip.id,
            job_id=clip.job_id,
            rank=clip.rank,
            start_s=clip.start_s,
            end_s=clip.end_s,
            duration_s=clip.duration_s,
            start_word=clip.start_word,
            end_word=clip.end_word,
            title=clip.title,
            hook=clip.hook,
            score=clip.score,
            reason=clip.reason,
            status=clip.status,
            user_trimmed=clip.user_trimmed,
            caption_style=edit.caption_style if edit else "bold_pop",
            ratio=edit.ratio if edit else "9:16",
            caption_scale=edit.caption_scale if edit else 60,
            caption_position=edit.caption_position if edit else "bottom_center",
            caption_x=edit.caption_x if edit else 50,
            caption_y=edit.caption_y if edit else 88,
            frame_mode=edit.frame_mode if edit else "crop",
            frame_scale=edit.frame_scale if edit else 85,
            face_scale=edit.face_scale if edit else 100,
            face_x=edit.face_x if edit else 0,
            face_y=edit.face_y if edit else 0,
            game_scale=edit.game_scale if edit else 100,
            game_x=edit.game_x if edit else 0,
            game_y=edit.game_y if edit else 0,
            frame_background=edit.frame_background if edit else "#000000",
            video_filter=edit.video_filter if edit else "original",
            channel_name=edit.channel_name if edit else "",
            channel_position=edit.channel_position if edit else "top_center",
            exports=[ExportOut.of(e) for e in (exports or [])],
            metadata=metadata,
        )


class ClipPatchIn(BaseModel):
    start_s: float | None = Field(default=None, ge=0)
    end_s: float | None = Field(default=None, gt=0)
    title: str | None = None
    status: Literal["candidate", "kept", "discarded", "exported"] | None = None


class ManualClipIn(BaseModel):
    start_s: float = Field(ge=0, allow_inf_nan=False)
    end_s: float = Field(gt=0, allow_inf_nan=False)
    title: str = Field(default="Manual clip", min_length=1, max_length=120)


class CaptionPatchIn(BaseModel):
    """Word-level caption edits for one clip."""

    words: list[WordOut] | None = None
    caption_style: str | None = None
    ratio: Literal["9:16", "1:1", "16:9"] | None = None
    caption_scale: int | None = Field(default=None, ge=25, le=110)
    caption_position: (
        Literal[
            "top_left",
            "top_center",
            "top_right",
            "center_left",
            "center",
            "center_right",
            "bottom_left",
            "bottom_center",
            "bottom_right",
            "top",
            "center",
            "bottom",
        ]
        | None
    ) = None
    caption_x: int | None = Field(default=None, ge=0, le=100)
    caption_y: int | None = Field(default=None, ge=0, le=100)
    frame_mode: (
        Literal["crop", "fit", "blur_background", "solid_background", "gameplay", "podcast_split"]
        | None
    ) = None
    frame_scale: int | None = Field(default=None, ge=50, le=400)
    face_scale: int | None = Field(default=None, ge=50, le=400)
    face_x: int | None = Field(default=None, ge=-100, le=100)
    face_y: int | None = Field(default=None, ge=-100, le=100)
    game_scale: int | None = Field(default=None, ge=50, le=400)
    game_x: int | None = Field(default=None, ge=-100, le=100)
    game_y: int | None = Field(default=None, ge=-100, le=100)
    frame_background: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    video_filter: VideoFilterKey | None = None
    channel_name: str | None = Field(default=None, max_length=64)
    channel_position: Literal["top_left", "top_center", "top_right"] | None = None


class ExportRequestIn(BaseModel):
    ratio: Literal["9:16", "1:1", "16:9"] = "9:16"
    style: str = "bold_pop"
    write_srt: bool = False
    caption_scale: int = Field(default=60, ge=25, le=110)
    caption_position: Literal[
        "top_left",
        "top_center",
        "top_right",
        "center_left",
        "center",
        "center_right",
        "bottom_left",
        "bottom_center",
        "bottom_right",
        "top",
        "center",
        "bottom",
    ] = "bottom_center"
    caption_x: int = Field(default=50, ge=0, le=100)
    caption_y: int = Field(default=88, ge=0, le=100)
    frame_mode: Literal[
        "crop", "fit", "blur_background", "solid_background", "gameplay", "podcast_split"
    ] = "crop"
    frame_scale: int = Field(default=85, ge=50, le=400)
    face_scale: int = Field(default=100, ge=50, le=400)
    face_x: int = Field(default=0, ge=-100, le=100)
    face_y: int = Field(default=0, ge=-100, le=100)
    game_scale: int = Field(default=100, ge=50, le=400)
    game_x: int = Field(default=0, ge=-100, le=100)
    game_y: int = Field(default=0, ge=-100, le=100)
    frame_background: str = Field(default="#000000", pattern=r"^#[0-9A-Fa-f]{6}$")
    video_filter: VideoFilterKey = "original"
    channel_name: str = Field(default="", max_length=64)
    channel_position: Literal["top_left", "top_center", "top_right"] = "top_center"
    # Optional per-export soundtrack overrides. Omitted values keep the
    # soundtrack configured when the job was created.
    music_enabled: bool | None = None
    background_music_source_id: str | None = None
    music_volume: int | None = Field(default=None, ge=0, le=100)
    source_audio_volume: int | None = Field(default=None, ge=0, le=150)
    music_auto_pick: bool | None = None
    music_start_s: float | None = Field(default=None, ge=0)


class VideoPresetIn(BaseModel):
    name: str = Field(min_length=1, max_length=48)
    settings: JobSettingsIn


class VideoPresetOut(BaseModel):
    id: str
    name: str
    settings: dict[str, Any]
    created_at: str
    updated_at: str


class CaptionStyleOut(BaseModel):
    key: str
    label: str
    description: str
    #: Enough for the UI to approximate the look in HTML/CSS before rendering.
    preview: dict[str, Any]


class ProviderStatusOut(BaseModel):
    name: str
    available: bool
    detail: str = ""
    models: list[str] = Field(default_factory=list)
    requires_key: bool = True
    has_key: bool = False


class SettingsOut(BaseModel):
    active_provider: str
    providers: dict[str, dict[str, Any]]
    whisper: dict[str, Any]
    clips: dict[str, Any]
    ingest: dict[str, Any]
    export: dict[str, Any]
    automation: dict[str, Any] = Field(default_factory=dict)
    insecure_secret_storage: bool
    #: Which providers have a key stored. The keys themselves never leave the
    #: keyring, so the UI shows presence, not value.
    keys_present: dict[str, bool] = Field(default_factory=dict)


class SettingsIn(BaseModel):
    active_provider: str | None = None
    providers: dict[str, dict[str, Any]] | None = None
    whisper: dict[str, Any] | None = None
    clips: dict[str, Any] | None = None
    ingest: dict[str, Any] | None = None
    export: dict[str, Any] | None = None
    automation: dict[str, Any] | None = None


class SecretIn(BaseModel):
    key: str
    value: str


class SystemOut(BaseModel):
    ready: bool
    python_version: str
    platform: str
    ffmpeg_version: str | None
    has_libass: bool
    nvenc_works: bool
    accel: str
    gpu_name: str | None
    compute_type: str
    diarization_available: bool


class SocialAccountIn(BaseModel):
    platform: Literal["youtube", "instagram", "facebook", "tiktok", "x", "linkedin"]
    name: str = Field(min_length=1, max_length=120)
    username: str = Field(default="", max_length=120)
    zernio_account_id: str = Field(min_length=1, max_length=160)
    zernio_profile_id: str = Field(default="", max_length=160)


class SocialAccountPatchIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    username: str | None = Field(default=None, max_length=120)
    zernio_profile_id: str | None = Field(default=None, max_length=160)
    enabled: bool | None = None


class SocialAccountOut(BaseModel):
    id: str
    platform: str
    name: str
    username: str
    zernio_account_id: str
    zernio_profile_id: str
    enabled: bool
    status: str
    created_at: str
    updated_at: str


class AccountConnectIn(BaseModel):
    platform: Literal["youtube", "instagram", "facebook", "tiktok", "x", "linkedin"]
    profile_id: str = Field(min_length=1, max_length=160)


class ZernioSecretIn(BaseModel):
    value: str = Field(min_length=1, max_length=500)


class ClipMetadataIn(BaseModel):
    title: str = Field(min_length=1, max_length=100)
    youtube_description: str = Field(default="", max_length=5000)
    captions: dict[str, str] = Field(default_factory=dict)
    hashtags: list[str] = Field(default_factory=list, max_length=20)
    hook: str = Field(default="", max_length=500)
    category: str = Field(default="", max_length=120)
    thumbnail_keywords: list[str] = Field(default_factory=list, max_length=12)
    posting_time_category: str = Field(default="", max_length=120)
    privacy: dict[str, Any] = Field(default_factory=dict)
    approved: bool = False


class GenerateMetadataOut(ClipMetadataIn):
    clip_id: str
    updated_at: str


class PublishQueueIn(BaseModel):
    export_id: str
    account_ids: list[str] = Field(min_length=1, max_length=30)
    schedule_time: datetime | None = None
    publish_now: bool = False
    dry_run: bool = False
    approved: bool = False
