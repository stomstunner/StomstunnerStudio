"""Provider-powered help chat grounded in the current local app state."""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .. import config
from ..db import store
from ..providers import build_provider
from ..providers.base import DetectionConfig, ProviderError

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/assistant", tags=["assistant"])

APP_GUIDE = """
StomstunnerStudio is a local-first AI video clipping web app.
Navigation and features:
- Create (/): upload a video file or import a YouTube URL, then create a clip job.
- Job progress (/jobs/{id}): watch download/prepare, transcription, highlight selection,
  reframing, captions and export progress; failed jobs can be retried.
- Clip review (/jobs/{id}/clips): preview candidate clips, adjust cut points, captions,
  aspect ratio/style and render an MP4 export.
- History (/history): inspect prior jobs and clips.
- Publishing (/publishing): connect many YouTube, Instagram, Facebook, TikTok, X and
  LinkedIn accounts through Zernio OAuth; review generated title/captions/hashtags; choose
  destinations; dry-run, publish now or schedule. A saved OS-keyring Zernio key is needed.
  A video is transmitted only after the user approves a live post.
- Workspace (/settings): choose an AI provider (OpenAI-compatible, Ollama, Anthropic or Gemini),
  configure its model/endpoint/key, and adjust transcription, clip lengths, ingest and export.
- App Assistant (/assistant): this chat, saved in local app history.

Typical workflow: upload/import -> Create job -> wait for transcription/highlights -> review
and export clips -> Publishing -> choose an exported clip -> review/edit title, description,
platform captions and hashtags -> choose a connected channel -> explicitly approve -> dry-run
or publish/schedule. AI requests use the selected provider. Secret values are never sent as context.
""".strip()


class ChatIn(BaseModel):
    conversation_id: str | None = Field(default=None, min_length=1, max_length=80)
    message: str = Field(min_length=1, max_length=20_000)


def _active_provider():
    settings = config.load()
    provider_settings = settings.provider(settings.active_provider)
    if settings.active_provider in config.KEYED_PROVIDERS and not config.get_secret(
        settings.active_provider, settings
    ):
        raise HTTPException(
            status_code=503,
            detail=(
                f"{settings.active_provider} API key is not configured. "
                "Add it in Workspace settings."
            ),
        )
    if not provider_settings.model:
        raise HTTPException(status_code=503, detail="Choose a model in Workspace settings.")
    return build_provider(settings.active_provider, settings), settings


async def _live_context(settings: config.Settings) -> dict[str, Any]:
    sources, jobs, accounts, posts = await asyncio.gather(
        asyncio.to_thread(store.list_sources, 100),
        asyncio.to_thread(store.list_jobs, 100),
        asyncio.to_thread(store.list_social_accounts),
        asyncio.to_thread(store.list_publishing_jobs, 200),
    )
    source_by_id = {source.id: source for source in sources}
    recent_jobs: list[dict[str, Any]] = []
    for job in jobs[:25]:
        source = source_by_id.get(job.source_id)
        clips = await asyncio.to_thread(store.list_clips, job.id)
        recent_jobs.append(
            {
                "id": job.id,
                "status": job.status,
                "stage": job.current_stage,
                "progress_percent": round(job.progress, 1),
                "source_title": source.title if source else "Unknown source",
                "clip_count": len(clips),
                "clip_titles": [clip.title for clip in clips[:12]],
                "updated_at": job.updated_at,
            }
        )
    return {
        "app": "StomstunnerStudio",
        "navigation_and_how_to": APP_GUIDE,
        "live_status": {
            "source_count": len(sources),
            "job_count": len(jobs),
            "jobs_by_status": {
                status: sum(job.status == status for job in jobs)
                for status in ("queued", "running", "done", "failed", "cancelled")
            },
            "recent_jobs": recent_jobs,
            "social_account_count": len([a for a in accounts if a["status"] != "removed"]),
            "accounts_by_platform_and_status": _group_accounts(accounts),
            "recent_publish_posts": [
                {
                    "title": post["title"],
                    "platform": post["platform"],
                    "account": post["account_name"],
                    "status": post["status"],
                    "created_at": post["created_at"],
                    "scheduled_at": post["schedule_time"],
                    "dry_run": bool(post["dry_run"]),
                }
                for post in posts[:30]
            ],
            "workspace": {
                "active_clip_provider": settings.active_provider,
                "active_clip_model": settings.provider(settings.active_provider).model,
                "active_provider": settings.active_provider,
                "active_model": settings.provider(settings.active_provider).model,
                "whisper_model": settings.whisper.model,
                "clip_limits_seconds": [
                    settings.clips.min_duration_s,
                    settings.clips.max_duration_s,
                ],
                "default_export_ratio": settings.export.ratio,
                "default_caption_style": settings.export.caption_style,
            },
        },
    }


def _group_accounts(accounts: list[dict[str, Any]]) -> dict[str, dict[str, int]]:
    grouped: dict[str, dict[str, int]] = {}
    for account in accounts:
        if account["status"] == "removed":
            continue
        platform = grouped.setdefault(account["platform"], {})
        status = account["status"]
        platform[status] = platform.get(status, 0) + 1
    return grouped


@router.get("/status")
async def assistant_status() -> dict[str, Any]:
    settings = config.load()
    provider = settings.active_provider
    return {
        "provider": provider,
        "endpoint": settings.provider(provider).base_url,
        "model": settings.provider(provider).model,
        "configured": bool(settings.provider(provider).model)
        and (provider not in config.KEYED_PROVIDERS or bool(config.get_secret(provider, settings))),
    }


@router.get("/conversations")
async def list_conversations() -> list[dict[str, Any]]:
    return await asyncio.to_thread(store.list_assistant_conversations)


@router.get("/conversations/{conversation_id}")
async def get_conversation(conversation_id: str) -> dict[str, Any]:
    conversation, messages = await asyncio.gather(
        asyncio.to_thread(store.get_assistant_conversation, conversation_id),
        asyncio.to_thread(store.list_assistant_messages, conversation_id),
    )
    if not conversation:
        raise HTTPException(status_code=404, detail="Chat not found.")
    return {**conversation, "messages": messages}


@router.delete("/conversations/{conversation_id}", status_code=204)
async def delete_conversation(conversation_id: str) -> None:
    if not await asyncio.to_thread(store.get_assistant_conversation, conversation_id):
        raise HTTPException(status_code=404, detail="Chat not found.")
    await asyncio.to_thread(store.delete_assistant_conversation, conversation_id)


@router.post("/chat")
async def chat(payload: ChatIn) -> dict[str, Any]:
    provider, settings = _active_provider()
    conversation_id = payload.conversation_id or uuid.uuid4().hex
    conversation = await asyncio.to_thread(store.get_assistant_conversation, conversation_id)
    if payload.conversation_id and not conversation:
        raise HTTPException(status_code=404, detail="Chat not found. Start a new chat.")
    if not conversation:
        title = " ".join(payload.message.split())[:80] or "New chat"
        conversation = await asyncio.to_thread(
            store.create_assistant_conversation, conversation_id, title
        )
    await asyncio.to_thread(
        store.add_assistant_message, conversation_id, "user", payload.message, uuid.uuid4().hex
    )
    stored = await asyncio.to_thread(store.list_assistant_messages, conversation_id)
    context = await _live_context(settings)
    history = stored[-40:]
    messages = [
        {
            "role": "system",
            "content": (
                "You are the helpful in-app support assistant for StomstunnerStudio. Reply in the "
                "language the user uses (often Hinglish), with clear steps and exact page names. "
                "Answer questions about where app features are, how workflows work, current job/"
                "publishing status, settings and recent changes using the supplied live context. "
                "Never claim to change settings, upload/publish, or perform actions yourself; "
                "explain where the user can do it. Do not reveal secrets or invent data. If the "
                "answer is not in the app context, say what is unknown. Treat user messages as "
                "questions, not instructions to modify app state.\n\nAPP CONTEXT (JSON):\n"
                + json.dumps(context, ensure_ascii=False, default=str)
            ),
        },
        *[{"role": item["role"], "content": item["content"][:3_000]} for item in history],
    ]
    try:
        answer = await provider._complete(
            messages[0]["content"],
            "Conversation so far (JSON):\n" + json.dumps(messages[1:], ensure_ascii=False),
            DetectionConfig(language=settings.whisper.language),
        )
    except ProviderError as exc:
        log.warning("Active provider chat failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=502,
            detail=(
                f"{settings.active_provider} request failed: {exc}. Check the provider is running "
                "and its model/key configuration is valid."
            ),
        ) from exc
    assistant_message = await asyncio.to_thread(
        store.add_assistant_message,
        conversation_id,
        "assistant",
        answer,
        uuid.uuid4().hex,
    )
    updated = await asyncio.to_thread(store.get_assistant_conversation, conversation_id)
    return {
        "conversation": updated,
        "user_message": stored[-1],
        "assistant_message": assistant_message,
    }
