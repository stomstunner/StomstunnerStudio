"""Clip review, editing, preview media, and export."""

from __future__ import annotations

import asyncio
import logging
import subprocess
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from .. import paths
from ..config import load as load_settings
from ..db import store
from ..db.models import MANUAL_CLIP_REASON, Clip, Export, new_id
from ..pipeline import captions as captions_module
from ..pipeline import export as export_module
from ..pipeline import quality as quality_module
from ..pipeline.reframe.croppath import CropPath, centre_crop
from ..pipeline.runner import JobWorkspace
from ..pipeline.transcript import Transcript, Word
from .schemas import (
    CaptionPatchIn,
    CaptionStyleOut,
    ClipOut,
    ClipPatchIn,
    ExportOut,
    ExportRequestIn,
    ManualClipIn,
    WordOut,
)

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["clips"])


def _clip_out(clip) -> ClipOut:
    edit = store.get_clip_edit(clip.id)
    exports = store.list_exports(clip.id)
    metadata = store.get_clip_metadata(clip.id)
    return ClipOut.of(clip, edit=edit, exports=exports, metadata=metadata)


async def list_clips_for_job(job_id: str) -> list[ClipOut]:
    job = await asyncio.to_thread(store.get_job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    clips = await asyncio.to_thread(store.list_clips, job_id)
    return [await asyncio.to_thread(_clip_out, clip) for clip in clips]


@router.post("/jobs/{job_id}/clips/manual", response_model=ClipOut, status_code=201)
async def create_manual_clip(job_id: str, payload: ManualClipIn) -> ClipOut:
    """Create a user-selected clip when automatic highlight detection found none."""
    job = await asyncio.to_thread(store.get_job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    source = await asyncio.to_thread(store.get_source, job.source_id)
    if source is None:
        raise HTTPException(status_code=404, detail="Source not found.")
    if payload.end_s <= payload.start_s:
        raise HTTPException(status_code=400, detail="End must come after start.")
    if source.duration_s > 0 and payload.end_s > source.duration_s:
        raise HTTPException(
            status_code=400, detail="Clip end cannot be past the source video duration."
        )

    transcript = await asyncio.to_thread(_load_transcript, job_id)
    first, last = transcript.indices_in_range(payload.start_s, payload.end_s)
    if first >= last:
        raise HTTPException(
            status_code=400,
            detail="That time range contains no transcript words. Choose a range with speech.",
        )

    title = payload.title.strip() or "Manual clip"
    clips = await asyncio.to_thread(store.list_clips, job_id)
    clip = Clip(
        id=new_id(),
        job_id=job_id,
        rank=max((existing.rank for existing in clips), default=0) + 1,
        start_s=payload.start_s,
        end_s=payload.end_s,
        start_word=first,
        end_word=last - 1,
        title=title,
        hook=transcript.text_between(first, last - 1),
        score=0,
        reason=MANUAL_CLIP_REASON,
        user_trimmed=True,
    )
    await asyncio.to_thread(store.create_clip, clip)
    return await asyncio.to_thread(_clip_out, clip)


@router.get("/clips/{clip_id}", response_model=ClipOut)
async def get_clip(clip_id: str) -> ClipOut:
    clip = await asyncio.to_thread(store.get_clip, clip_id)
    if clip is None:
        raise HTTPException(status_code=404, detail="Clip not found.")
    return await asyncio.to_thread(_clip_out, clip)


@router.get("/clips/{clip_id}/music-segment")
async def suggest_music_segment(clip_id: str, source_id: str) -> dict:
    """Analyze a soundtrack and return its strongest clip-length passage."""
    clip = await asyncio.to_thread(store.get_clip, clip_id)
    if clip is None:
        raise HTTPException(status_code=404, detail="Clip not found.")
    source = await asyncio.to_thread(store.get_source, source_id)
    if source is None:
        raise HTTPException(status_code=404, detail="Soundtrack not found.")
    if not source.has_audio:
        raise HTTPException(status_code=422, detail="The selected soundtrack has no audio stream.")
    try:
        return await asyncio.to_thread(
            export_module.music_segment_preview,
            Path(source.path),
            clip.end_s - clip.start_s,
        )
    except (OSError, RuntimeError, ValueError, subprocess.CalledProcessError) as exc:
        log.warning("Could not analyze soundtrack %s: %s", source_id, exc)
        raise HTTPException(status_code=422, detail="Could not analyze this soundtrack.") from exc


@router.get("/clips/{clip_id}/words", response_model=list[WordOut])
async def clip_words(clip_id: str) -> list[WordOut]:
    """Words for a clip — the caption editor's source of truth.

    Returns the user's edited words when they exist, falling back to the
    transcript's originals.
    """
    clip = await asyncio.to_thread(store.get_clip, clip_id)
    if clip is None:
        raise HTTPException(status_code=404, detail="Clip not found.")

    edit = await asyncio.to_thread(store.get_clip_edit, clip_id)
    if edit is not None and edit.edited_words:
        return [WordOut(**word) for word in edit.edited_words]

    transcript = await asyncio.to_thread(_load_transcript, clip.job_id)
    words = transcript.slice(clip.start_word, clip.end_word)
    return [WordOut(text=w.text, start=w.start, end=w.end, speaker=w.speaker) for w in words]


@router.get("/clips/{clip_id}/crop-path")
async def clip_crop_path(clip_id: str) -> dict:
    """The computed crop path for a clip, so the preview can match the export.

    Without this the review player can only centre-crop, which on a tracked shot
    shows different framing from the file that gets rendered — sometimes with
    the speaker half out of frame. Before reframe has run, return the same
    centre-crop fallback used by export rather than an expected 404.
    """
    clip = await asyncio.to_thread(store.get_clip, clip_id)
    if clip is None:
        raise HTTPException(status_code=404, detail="Clip not found.")

    job = await asyncio.to_thread(store.get_job, clip.job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    source = await asyncio.to_thread(store.get_source, job.source_id)
    if source is None:
        raise HTTPException(status_code=404, detail="Source not found.")
    edit = await asyncio.to_thread(store.get_clip_edit, clip_id)
    ratio = edit.ratio if edit else (job.settings.get("export") or {}).get("ratio", "9:16")
    crop_path = await asyncio.to_thread(
        _crop_path_for, JobWorkspace(clip.job_id), clip, source, ratio
    )
    return crop_path.to_dict()


@router.patch("/clips/{clip_id}", response_model=ClipOut)
async def patch_clip(clip_id: str, payload: ClipPatchIn) -> ClipOut:
    """Trim, retitle, or keep/discard a clip.

    A trim re-derives the word range from the new times, so captions stay in
    step with the boundaries without the client having to compute indices.
    """
    clip = await asyncio.to_thread(store.get_clip, clip_id)
    if clip is None:
        raise HTTPException(status_code=404, detail="Clip not found.")

    start_s = payload.start_s if payload.start_s is not None else clip.start_s
    end_s = payload.end_s if payload.end_s is not None else clip.end_s
    if end_s <= start_s:
        raise HTTPException(status_code=400, detail="End must come after start.")

    trimmed = payload.start_s is not None or payload.end_s is not None
    start_word = end_word = None

    if trimmed:
        transcript = await asyncio.to_thread(_load_transcript, clip.job_id)
        first, last = transcript.indices_in_range(start_s, end_s)
        start_word, end_word = first, max(first, last - 1)

    await asyncio.to_thread(
        store.update_clip,
        clip_id,
        start_s=start_s if trimmed else None,
        end_s=end_s if trimmed else None,
        start_word=start_word,
        end_word=end_word,
        title=payload.title,
        status=payload.status,
        user_trimmed=True if trimmed else None,
    )

    updated = await asyncio.to_thread(store.get_clip, clip_id)
    return await asyncio.to_thread(_clip_out, updated)


@router.patch("/clips/{clip_id}/captions", response_model=ClipOut)
async def patch_captions(clip_id: str, payload: CaptionPatchIn) -> ClipOut:
    """Store word-level caption edits and style choices for a clip."""
    clip = await asyncio.to_thread(store.get_clip, clip_id)
    if clip is None:
        raise HTTPException(status_code=404, detail="Clip not found.")

    if payload.caption_style is not None:
        try:
            captions_module.get_style(payload.caption_style)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    existing = await asyncio.to_thread(store.get_clip_edit, clip_id)
    from ..db.models import ClipEdit

    edit = ClipEdit(
        clip_id=clip_id,
        edited_words=(
            [w.model_dump() for w in payload.words]
            if payload.words is not None
            else (existing.edited_words if existing else None)
        ),
        caption_style=payload.caption_style or (existing.caption_style if existing else "bold_pop"),
        ratio=payload.ratio or (existing.ratio if existing else "9:16"),
        caption_size=existing.caption_size if existing else "medium",
        caption_scale=payload.caption_scale
        if payload.caption_scale is not None
        else (existing.caption_scale if existing else 60),
        caption_position=payload.caption_position
        or (existing.caption_position if existing else "bottom"),
        caption_x=(
            payload.caption_x
            if payload.caption_x is not None
            else (existing.caption_x if existing else 50)
        ),
        caption_y=(
            payload.caption_y
            if payload.caption_y is not None
            else (existing.caption_y if existing else 88)
        ),
        frame_mode=payload.frame_mode or (existing.frame_mode if existing else "crop"),
        frame_scale=payload.frame_scale
        if payload.frame_scale is not None
        else (existing.frame_scale if existing else 85),
        face_scale=payload.face_scale
        if payload.face_scale is not None
        else (existing.face_scale if existing else 100),
        face_x=payload.face_x
        if payload.face_x is not None
        else (existing.face_x if existing else 0),
        face_y=payload.face_y
        if payload.face_y is not None
        else (existing.face_y if existing else 0),
        game_scale=payload.game_scale
        if payload.game_scale is not None
        else (existing.game_scale if existing else 100),
        game_x=payload.game_x
        if payload.game_x is not None
        else (existing.game_x if existing else 0),
        game_y=payload.game_y
        if payload.game_y is not None
        else (existing.game_y if existing else 0),
        frame_background=payload.frame_background
        or (existing.frame_background if existing else "#000000"),
        video_filter=payload.video_filter or (existing.video_filter if existing else "original"),
        channel_name=payload.channel_name
        if payload.channel_name is not None
        else (existing.channel_name if existing else ""),
        channel_position=payload.channel_position
        or (existing.channel_position if existing else "top_center"),
    )
    await asyncio.to_thread(store.upsert_clip_edit, edit)

    return await asyncio.to_thread(_clip_out, clip)


@router.post("/clips/{clip_id}/export", response_model=ExportOut, status_code=201)
async def export_clip(clip_id: str, payload: ExportRequestIn) -> ExportOut:
    """Render one clip and return its download link."""
    clip = await asyncio.to_thread(store.get_clip, clip_id)
    if clip is None:
        raise HTTPException(status_code=404, detail="Clip not found.")

    job = await asyncio.to_thread(store.get_job, clip.job_id)
    source = await asyncio.to_thread(store.get_source, job.source_id) if job else None
    if job is None or source is None:
        raise HTTPException(status_code=404, detail="The clip's source is missing.")

    try:
        style = captions_module.get_style(payload.style)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    from dataclasses import replace

    style = replace(
        style,
        size_ratio=style.size_ratio * payload.caption_scale / 100,
        caption_position=payload.caption_position,
        caption_x=payload.caption_x,
        caption_y=payload.caption_y,
    )

    words = [
        Word(text=w.text, start=w.start, end=w.end, speaker=w.speaker)
        for w in await clip_words(clip_id)
    ]

    from ..config import Settings

    settings = (
        Settings.model_validate(job.settings)
        if "export" in job.settings and "providers" in job.settings
        else load_settings()
    )
    settings.export.write_srt = payload.write_srt
    if payload.music_enabled is not None:
        settings.export.music_enabled = payload.music_enabled
    if payload.background_music_source_id is not None:
        settings.export.background_music_source_id = payload.background_music_source_id
        settings.export.music_enabled = True
    if payload.music_volume is not None:
        settings.export.music_volume = payload.music_volume
    if payload.source_audio_volume is not None:
        settings.export.source_audio_volume = payload.source_audio_volume
    if payload.music_auto_pick is not None:
        settings.export.music_auto_pick = payload.music_auto_pick
    music_source = (
        await asyncio.to_thread(store.get_source, settings.export.background_music_source_id)
        if settings.export.music_enabled
        else None
    )
    if settings.export.music_enabled and music_source is None:
        raise HTTPException(
            status_code=400,
            detail="The selected background music source is missing.",
        )
    if music_source is not None and not music_source.has_audio:
        raise HTTPException(status_code=400, detail="The selected soundtrack has no audio stream.")
    if (
        music_source is not None
        and payload.music_start_s is not None
        and not settings.export.music_auto_pick
        and payload.music_start_s > max(0.0, music_source.duration_s - (clip.end_s - clip.start_s))
    ):
        raise HTTPException(
            status_code=422,
            detail="The selected soundtrack segment must start early enough to fit this clip.",
        )

    workspace = JobWorkspace(clip.job_id)
    crop_path = await asyncio.to_thread(_crop_path_for, workspace, clip, source, payload.ratio)
    for segment in crop_path.segments:
        segment.fit = False

    filename = export_module.output_filename(clip.title or f"clip-{clip.rank}", payload.ratio)
    # Re-exports may use a different soundtrack or mix. Keep each render
    # immutable so old download links never silently change underneath users.
    render_id = new_id()
    brand_slug = export_module.slugify_title(payload.channel_name, max_length=18) or "no-brand"
    destination = (
        paths.exports_dir()
        / clip.job_id
        / filename.replace(
            ".mp4",
            f"_{payload.caption_scale}pct_{payload.frame_mode}_{payload.caption_position}_{brand_slug}_{render_id[:8]}.mp4",
        )
    )

    request = export_module.ExportRequest(
        source=Path(source.path),
        destination=destination,
        start_s=clip.start_s,
        end_s=clip.end_s,
        crop_path=crop_path,
        words=words,
        style=style,
        ratio=payload.ratio,
        frame_mode=payload.frame_mode,
        frame_scale=payload.frame_scale,
        face_scale=payload.face_scale,
        face_x=payload.face_x,
        face_y=payload.face_y,
        game_scale=payload.game_scale,
        game_x=payload.game_x,
        game_y=payload.game_y,
        frame_background=payload.frame_background,
        video_filter=payload.video_filter,
        channel_name=payload.channel_name,
        channel_position=payload.channel_position,
        background_music=Path(music_source.path) if music_source else None,
        music_volume=settings.export.music_volume,
        source_audio_volume=settings.export.source_audio_volume,
        music_auto_pick=settings.export.music_auto_pick,
        music_start_s=(payload.music_start_s if not settings.export.music_auto_pick else None),
        source_has_audio=source.has_audio,
    )

    try:
        await asyncio.to_thread(
            export_module.export_clip,
            request,
            work_dir=workspace.captions_dir,
            settings=settings.export,
        )
    except export_module.ExportError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    record = Export(
        id=render_id,
        clip_id=clip_id,
        path=str(destination),
        ratio=payload.ratio,
        style=f"{style.key} · {payload.caption_scale}%",
        size_bytes=destination.stat().st_size,
    )
    await asyncio.to_thread(store.create_export, record)
    await asyncio.to_thread(
        store.save_export_quality,
        record.id,
        quality_module.inspect_export(
            destination, payload.ratio, source.has_audio or request.background_music is not None
        ),
    )
    await asyncio.to_thread(store.update_clip, clip_id, status="exported")

    return ExportOut.of(record)


@router.get("/exports/{export_id}/quality")
async def export_quality(export_id: str) -> dict:
    record = await asyncio.to_thread(store.get_export, export_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Export not found.")
    report = await asyncio.to_thread(store.get_export_quality, export_id)
    if report is None:
        clip = await asyncio.to_thread(store.get_clip, record.clip_id)
        job = await asyncio.to_thread(store.get_job, clip.job_id) if clip else None
        source = await asyncio.to_thread(store.get_source, job.source_id) if job else None
        report = await asyncio.to_thread(
            quality_module.inspect_export,
            Path(record.path),
            record.ratio,
            source.has_audio if source else True,
        )
        await asyncio.to_thread(store.save_export_quality, export_id, report)
    return report


@router.get("/exports/{export_id}/download")
async def download_export(export_id: str) -> FileResponse:
    record = await asyncio.to_thread(store.get_export, export_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Export not found.")

    path = Path(record.path)
    if not path.exists():
        raise HTTPException(status_code=410, detail="The exported file has been moved or deleted.")

    return FileResponse(path, media_type="video/mp4", filename=path.name)


@router.delete("/clips/{clip_id}/exports/{export_id}", status_code=204)
async def delete_clip_export(clip_id: str, export_id: str) -> None:
    record = await asyncio.to_thread(store.get_export, export_id)
    if record is None or record.clip_id != clip_id:
        raise HTTPException(status_code=404, detail="Export not found for this clip.")
    path = Path(record.path).resolve()
    export_root = paths.exports_dir().resolve()
    if not path.is_relative_to(export_root):
        raise HTTPException(
            status_code=400, detail="Export path is outside the managed media folder."
        )
    try:
        deleted_path = await asyncio.to_thread(store.delete_export, export_id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if deleted_path is None:
        raise HTTPException(status_code=404, detail="Export not found.")
    path.unlink(missing_ok=True)


@router.delete("/sources/{source_id}", status_code=204)
async def delete_audio_source(source_id: str) -> None:
    source = await asyncio.to_thread(store.get_source, source_id)
    if source is None:
        raise HTTPException(status_code=404, detail="Source not found.")
    path = Path(source.path).resolve()
    media_root = paths.media_dir().resolve()
    if not path.is_relative_to(media_root):
        raise HTTPException(
            status_code=400, detail="Source path is outside the managed media folder."
        )
    try:
        deleted_path = await asyncio.to_thread(store.delete_audio_source, source_id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if deleted_path is None:
        raise HTTPException(status_code=404, detail="Source not found.")
    source_dir = paths.source_media_dir(source_id).resolve()
    if source_dir.is_relative_to(media_root):
        import shutil

        await asyncio.to_thread(shutil.rmtree, source_dir, True)
    else:
        path.unlink(missing_ok=True)


@router.get("/jobs/{job_id}/media")
async def job_media(job_id: str) -> FileResponse:
    """Serve the source video, so the review player can scrub the original.

    Range requests are handled by FileResponse, which is what makes seeking in
    the preview player usable on a long source.
    """
    job = await asyncio.to_thread(store.get_job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")

    source = await asyncio.to_thread(store.get_source, job.source_id)
    if source is None or not Path(source.path).exists():
        raise HTTPException(status_code=404, detail="Source media not found.")

    return FileResponse(Path(source.path))


@router.get("/caption-styles", response_model=list[CaptionStyleOut])
async def caption_styles() -> list[CaptionStyleOut]:
    """Style presets, with enough detail for the UI to approximate them in CSS."""
    return [
        CaptionStyleOut(
            key=style.key,
            label=style.label,
            description=style.description,
            preview={
                "font": style.font,
                "primary": style.primary,
                "accent": style.accent,
                "outline": style.outline,
                "outlineWidth": style.outline_width,
                "bold": style.bold,
                "allCaps": style.all_caps,
                "sizeRatio": style.size_ratio,
                "marginRatio": style.margin_v_ratio,
                "boxed": style.boxed,
                "animation": style.animation,
                "scalePercent": style.scale_percent,
                "maxWords": style.max_words,
            },
        )
        for style in captions_module.PRESETS.values()
    ]


# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------


def _load_transcript(job_id: str) -> Transcript:
    workspace = JobWorkspace(job_id)
    if not workspace.transcript.exists():
        raise HTTPException(status_code=404, detail="This job has no transcript yet.")
    return Transcript.load(workspace.transcript)


def _crop_path_for(workspace: JobWorkspace, clip, source, ratio: str) -> CropPath:
    """Reuse the job's cached crop path, falling back to a centre crop.

    A re-export at a different ratio can't reuse a path computed for the
    original one, so the geometry is recomputed rather than stretched.
    """
    cached = workspace.crop_path(clip.id)
    if cached.exists() and ratio == "9:16":
        return CropPath.load(cached)

    aspect = {"9:16": (9, 16), "1:1": (1, 1), "16:9": (16, 9)}[ratio]
    return centre_crop(
        source.width or 1920,
        source.height or 1080,
        clip.end_s - clip.start_s,
        aspect_w=aspect[0],
        aspect_h=aspect[1],
    )
