"""Job lifecycle and the SSE progress stream."""

from __future__ import annotations

import asyncio
import logging
import shutil
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from sse_starlette.sse import EventSourceResponse

from .. import paths
from ..config import load as load_settings
from ..db import store
from ..db.models import Job, new_id
from ..jobs.events import broker
from ..jobs.queue import queue
from ..providers import PROVIDERS
from .schemas import JobCreateIn, JobOut, JobSettingsIn

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/jobs", tags=["jobs"])


def _apply_overrides(settings, overrides: JobSettingsIn):
    """Layer per-job overrides on top of saved settings."""
    merged = settings.model_copy(deep=True)

    if overrides.provider:
        if overrides.provider not in PROVIDERS:
            raise HTTPException(
                status_code=400,
                detail=f"Unknown provider. Choose one of: {', '.join(PROVIDERS)}.",
            )
        merged.active_provider = overrides.provider
    if overrides.whisper_model:
        merged.whisper.model = overrides.whisper_model
    if overrides.language is not None:
        merged.whisper.language = overrides.language
    if overrides.diarization is not None:
        merged.whisper.diarization = overrides.diarization
    if overrides.min_duration_s is not None:
        merged.clips.min_duration_s = overrides.min_duration_s
    if overrides.max_duration_s is not None:
        merged.clips.max_duration_s = overrides.max_duration_s
    if overrides.max_clips is not None:
        merged.clips.max_clips = overrides.max_clips
    if overrides.caption_style:
        merged.export.caption_style = overrides.caption_style
    if overrides.ratio:
        merged.export.ratio = overrides.ratio
    if overrides.caption_scale is not None:
        merged.export.caption_scale = overrides.caption_scale
    if overrides.caption_position:
        merged.export.caption_position = overrides.caption_position
    if overrides.caption_x is not None:
        merged.export.caption_x = overrides.caption_x
    if overrides.caption_y is not None:
        merged.export.caption_y = overrides.caption_y
    if overrides.frame_mode:
        merged.export.frame_mode = overrides.frame_mode
    elif overrides.layout:
        merged.export.frame_mode = "fit" if overrides.layout == "fit" else "crop"
    if overrides.frame_scale is not None:
        merged.export.frame_scale = overrides.frame_scale
    if overrides.frame_background:
        merged.export.frame_background = overrides.frame_background
    if overrides.video_filter:
        merged.export.video_filter = overrides.video_filter
    if overrides.channel_name is not None:
        merged.export.channel_name = overrides.channel_name
    if overrides.channel_position:
        merged.export.channel_position = overrides.channel_position
    if overrides.background_music_source_id is not None:
        merged.export.background_music_source_id = overrides.background_music_source_id
    if overrides.music_enabled is not None:
        merged.export.music_enabled = overrides.music_enabled
    if overrides.music_volume is not None:
        merged.export.music_volume = overrides.music_volume
    if overrides.source_audio_volume is not None:
        merged.export.source_audio_volume = overrides.source_audio_volume
    if overrides.music_auto_pick is not None:
        merged.export.music_auto_pick = overrides.music_auto_pick
    if overrides.moment_source:
        merged.clips.moment_source = overrides.moment_source
    if overrides.lead_in_s is not None:
        merged.clips.lead_in_s = overrides.lead_in_s

    return merged


@router.post("", response_model=JobOut, status_code=201)
async def create_job(payload: JobCreateIn) -> JobOut:
    source = await asyncio.to_thread(store.get_source, payload.source_id)
    if source is None:
        raise HTTPException(status_code=404, detail="Source not found.")

    settings = _apply_overrides(load_settings(), payload.settings)
    if settings.export.music_enabled:
        music = await asyncio.to_thread(
            store.get_source, settings.export.background_music_source_id
        )
        if music is None or not music.has_audio:
            raise HTTPException(
                status_code=400,
                detail="Import a YouTube music track with audio before starting this job.",
            )
    if settings.clips.min_duration_s >= settings.clips.max_duration_s:
        raise HTTPException(
            status_code=400, detail="Minimum clip length must be below the maximum."
        )

    job = Job(
        id=new_id(),
        source_id=source.id,
        provider=settings.active_provider,
        settings=settings.model_dump(mode="json"),
    )
    await asyncio.to_thread(store.create_job, job)
    queue.notify()

    return JobOut.of(job, source)


@router.get("", response_model=list[JobOut])
async def list_jobs(limit: int = 25) -> list[JobOut]:
    jobs = await asyncio.to_thread(store.list_jobs, limit)
    out: list[JobOut] = []
    for job in jobs:
        source = await asyncio.to_thread(store.get_source, job.source_id)
        out.append(JobOut.of(job, source))
    return out


@router.get("/{job_id}", response_model=JobOut)
async def get_job(job_id: str) -> JobOut:
    job = await asyncio.to_thread(store.get_job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    source = await asyncio.to_thread(store.get_source, job.source_id)
    return JobOut.of(job, source)


@router.get("/{job_id}/events")
async def job_events(job_id: str, request: Request) -> EventSourceResponse:
    """Stream progress for a job as Server-Sent Events."""
    job = await asyncio.to_thread(store.get_job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")

    async def stream():
        # Send the current state immediately: a client connecting mid-job (or
        # reconnecting) must not wait for the next progress tick to render.
        current = await asyncio.to_thread(store.get_job, job_id)
        if current is not None:
            yield {
                "event": "snapshot",
                "data": JobOut.of(current).model_dump_json(),
            }
            if current.status in ("done", "failed", "cancelled"):
                return

        async for event in broker.subscribe(job_id):
            if await request.is_disconnected():
                break
            yield {"event": event.type, "data": event.to_sse().split("data: ", 1)[-1].strip()}

    return EventSourceResponse(stream())


@router.post("/{job_id}/cancel", response_model=JobOut)
async def cancel_job(job_id: str) -> JobOut:
    job = await asyncio.to_thread(store.get_job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")

    if not queue.cancel(job_id):
        raise HTTPException(
            status_code=409, detail=f"Job is already {job.status}; nothing to cancel."
        )

    updated = await asyncio.to_thread(store.get_job, job_id)
    return JobOut.of(updated or job)


@router.post("/{job_id}/pause", response_model=JobOut)
async def pause_job(job_id: str) -> JobOut:
    job = await asyncio.to_thread(store.get_job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    if not queue.pause(job_id):
        raise HTTPException(
            status_code=409,
            detail=f"This job cannot be paused while {job.status}.",
        )
    updated = await asyncio.to_thread(store.get_job, job_id)
    return JobOut.of(updated or job)


@router.post("/{job_id}/resume", response_model=JobOut)
async def resume_job(job_id: str) -> JobOut:
    job = await asyncio.to_thread(store.get_job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    if job.status == "paused":
        if not queue.resume(job_id):
            raise HTTPException(status_code=409, detail="This job is no longer paused.")
    elif job.status in ("failed", "cancelled"):
        await asyncio.to_thread(store.update_job, job_id, status="queued", error=None, progress=0.0)
        queue.notify()
    else:
        raise HTTPException(
            status_code=409,
            detail=f"Only paused, failed, or cancelled jobs can resume (this one is {job.status}).",
        )
    updated = await asyncio.to_thread(store.get_job, job_id)
    return JobOut.of(updated or job)


@router.delete("/{job_id}", status_code=204)
async def delete_job(job_id: str) -> None:
    job = await asyncio.to_thread(store.get_job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    if queue.is_running(job_id):
        raise HTTPException(
            status_code=409,
            detail="Cancel the active job and wait for it to stop before deleting it.",
        )

    deleted = await asyncio.to_thread(store.delete_job, job_id)
    if deleted is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    export_paths, source_path = deleted
    export_root = paths.exports_dir().resolve()
    media_root = paths.media_dir().resolve()
    for raw_path in export_paths:
        path = Path(raw_path).resolve()
        if path.is_relative_to(export_root):
            try:
                path.unlink(missing_ok=True)
            except OSError:
                log.warning("Could not remove exported file for deleted job %s.", job_id)
    if source_path:
        path = Path(source_path).resolve()
        if path.is_relative_to(media_root):
            try:
                path.unlink(missing_ok=True)
            except OSError:
                log.warning("Could not remove source file for deleted job %s.", job_id)
    shutil.rmtree(paths.job_work_dir(job_id), ignore_errors=True)


@router.post("/{job_id}/retry", response_model=JobOut)
async def retry_job(job_id: str) -> JobOut:
    """Requeue a failed or cancelled job.

    Completed stages left their artifacts in ``work/{job_id}/``, so the retry
    resumes at the stage that failed rather than starting over.
    """
    job = await asyncio.to_thread(store.get_job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    if job.status not in ("failed", "cancelled"):
        raise HTTPException(
            status_code=409,
            detail=f"Only failed or cancelled jobs can be retried (this one is {job.status}).",
        )

    await asyncio.to_thread(store.update_job, job_id, status="queued", error=None, progress=0.0)
    queue.notify()

    updated = await asyncio.to_thread(store.get_job, job_id)
    return JobOut.of(updated or job)


@router.get("/{job_id}/clips")
async def job_clips(job_id: str):
    from .clips import list_clips_for_job

    return await list_clips_for_job(job_id)
