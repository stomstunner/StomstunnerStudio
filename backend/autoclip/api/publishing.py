"""Accounts, AI metadata, and explicitly approved publishing operations."""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException

from .. import config
from .. import publishing as zernio
from ..db import store
from ..db.models import new_id, utcnow
from ..pipeline.runner import JobWorkspace
from ..pipeline.transcript import Transcript
from ..providers import build_provider, detection_config
from ..providers.base import extract_json_object
from ..publishing import SUPPORTED_PLATFORMS, ZernioError
from .schemas import (
    AccountConnectIn,
    ClipMetadataIn,
    GenerateMetadataOut,
    PublishQueueIn,
    SocialAccountIn,
    SocialAccountOut,
    SocialAccountPatchIn,
    ZernioSecretIn,
)

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/publishing", tags=["publishing"])


def _account_out(row: dict[str, Any]) -> SocialAccountOut:
    return SocialAccountOut(**{**row, "enabled": bool(row["enabled"])})


def _http_error(exc: ZernioError) -> HTTPException:
    status = exc.status_code if 400 <= exc.status_code < 500 else 502
    return HTTPException(status_code=status, detail=str(exc))


def _remote_platform(value: str) -> str:
    return "twitter" if value == "x" else value


def _local_platform(value: str) -> str:
    return "x" if value == "twitter" else value


def _post_metrics(payload: dict[str, Any]) -> dict[str, Any]:
    """Normalize metric names across provider/platform payload variants."""
    aliases = {
        "views": ("views", "view_count", "viewcount", "video_views", "plays"),
        "likes": ("likes", "like_count", "likecount"),
        "comments": ("comments", "comment_count", "commentcount"),
        "shares": ("shares", "share_count", "sharecount", "reposts"),
        "reach": ("reach", "accounts_reached", "unique_views"),
        "watch_time_seconds": (
            "watch_time_seconds",
            "watchtime_seconds",
            "watch_time",
            "total_watch_time",
        ),
    }
    found: dict[str, Any] = {}
    stack: list[Any] = [payload]
    while stack:
        item = stack.pop()
        if isinstance(item, dict):
            normalized = {str(key).lower().replace("-", "_"): value for key, value in item.items()}
            for metric, names in aliases.items():
                if metric in found:
                    continue
                for name in names:
                    value = normalized.get(name)
                    if isinstance(value, (int, float)) and value >= 0:
                        found[metric] = value
                        break
                    if isinstance(value, str) and value.strip().replace(".", "", 1).isdigit():
                        found[metric] = float(value) if "." in value else int(value)
                        break
            stack.extend(item.values())
        elif isinstance(item, list):
            stack.extend(item)
    return found


@router.get("/status")
async def publishing_status() -> dict[str, bool]:
    return {"zernio_key_present": bool(config.get_secret("zernio"))}


@router.put("/key", status_code=204)
async def set_zernio_key(payload: ZernioSecretIn) -> None:
    if not config._keyring():
        raise HTTPException(
            status_code=503, detail="An OS keyring is required to store the Zernio key safely."
        )
    if not config.set_secret("zernio", payload.value.strip()):
        config.delete_secret("zernio")
        raise HTTPException(
            status_code=503, detail="The OS keyring could not store this key; no key was saved."
        )


@router.delete("/key", status_code=204)
async def delete_zernio_key() -> None:
    config.delete_secret("zernio")


@router.get("/profiles")
async def list_zernio_profiles() -> list[dict[str, Any]]:
    try:
        return await asyncio.to_thread(zernio.list_profiles)
    except ZernioError as exc:
        raise _http_error(exc) from exc


@router.get("/accounts", response_model=list[SocialAccountOut])
async def list_accounts() -> list[SocialAccountOut]:
    rows = await asyncio.to_thread(store.list_social_accounts)
    return [_account_out(row) for row in rows if row["status"] != "removed"]


@router.post("/accounts", response_model=SocialAccountOut, status_code=201)
async def add_account(payload: SocialAccountIn) -> SocialAccountOut:
    now = utcnow()
    account = {
        "id": new_id(),
        "platform": payload.platform,
        "name": payload.name.strip(),
        "username": payload.username.strip(),
        "zernio_account_id": payload.zernio_account_id.strip(),
        "zernio_profile_id": payload.zernio_profile_id.strip(),
        "enabled": 1,
        "status": "unverified",
        "created_at": now,
        "updated_at": now,
    }
    try:
        await asyncio.to_thread(store.save_social_account, account)
    except Exception as exc:
        if "UNIQUE" in str(exc):
            raise HTTPException(
                status_code=409, detail="That Zernio account ID is already added."
            ) from exc
        raise
    return _account_out(account)


@router.post("/accounts/sync", response_model=list[SocialAccountOut])
async def sync_accounts() -> list[SocialAccountOut]:
    try:
        remote_accounts = await asyncio.to_thread(zernio.list_accounts)
    except ZernioError as exc:
        raise _http_error(exc) from exc
    now = utcnow()
    seen_remote_ids: set[str] = set()
    for item in remote_accounts:
        platform = _local_platform(str(item.get("platform", "")))
        remote_id = str(item.get("id", ""))
        if platform not in SUPPORTED_PLATFORMS or not remote_id:
            continue
        seen_remote_ids.add(remote_id)
        profile = item.get("profileId")
        profile_id = str(profile.get("id", "")) if isinstance(profile, dict) else str(profile or "")
        old = await asyncio.to_thread(store.get_social_account_by_remote_id, remote_id)
        row = {
            "id": old["id"] if old else new_id(),
            "platform": platform,
            "name": item.get("displayName") or item.get("username") or remote_id,
            "username": item.get("username") or "",
            "zernio_account_id": remote_id,
            "zernio_profile_id": profile_id,
            "enabled": old["enabled"] if old else 1,
            "status": "connected" if item.get("isActive", True) else "disconnected",
            "created_at": old["created_at"] if old else now,
            "updated_at": now,
        }
        await asyncio.to_thread(store.save_social_account, row)
    rows = await asyncio.to_thread(store.list_social_accounts)
    for row in rows:
        if row["status"] == "connected" and row["zernio_account_id"] not in seen_remote_ids:
            await asyncio.to_thread(store.update_social_account, row["id"], status="disconnected")
    return [
        _account_out(row)
        for row in await asyncio.to_thread(store.list_social_accounts)
        if row["status"] != "removed"
    ]


@router.post("/connect-url")
async def account_connect_url(payload: AccountConnectIn) -> dict[str, str]:
    try:
        url = await asyncio.to_thread(
            zernio.connect_url, _remote_platform(payload.platform), payload.profile_id
        )
    except ZernioError as exc:
        raise _http_error(exc) from exc
    return {"auth_url": url}


@router.patch("/accounts/{account_id}", response_model=SocialAccountOut)
async def patch_account(account_id: str, payload: SocialAccountPatchIn) -> SocialAccountOut:
    row = await asyncio.to_thread(store.get_social_account, account_id)
    if not row:
        raise HTTPException(status_code=404, detail="Account not found.")
    fields = payload.model_dump(exclude_unset=True)
    if "enabled" in fields:
        fields["enabled"] = int(fields["enabled"])
    await asyncio.to_thread(store.update_social_account, account_id, **fields)
    return _account_out(await asyncio.to_thread(store.get_social_account, account_id))


@router.delete("/accounts/{account_id}", status_code=204)
async def remove_account(account_id: str) -> None:
    row = await asyncio.to_thread(store.get_social_account, account_id)
    if not row:
        raise HTTPException(status_code=404, detail="Account not found.")
    history = await asyncio.to_thread(store.list_account_post_history, account_id)
    if history:
        await asyncio.to_thread(
            store.update_social_account, account_id, enabled=0, status="removed"
        )
        return
    await asyncio.to_thread(store.delete_social_account, account_id)


@router.get("/metadata/{clip_id}")
async def get_metadata(clip_id: str) -> dict[str, Any]:
    clip = await asyncio.to_thread(store.get_clip, clip_id)
    if clip is None:
        raise HTTPException(status_code=404, detail="Clip not found.")
    return await asyncio.to_thread(store.get_clip_metadata, clip_id) or {
        "clip_id": clip_id,
        "title": clip.title,
        "youtube_description": "",
        "captions": {},
        "hashtags": [],
        "hook": clip.hook,
        "category": "",
        "thumbnail_keywords": [],
        "posting_time_category": "",
        "privacy": {"youtube": "unlisted"},
        "approved": False,
        "updated_at": "",
    }


@router.post("/metadata/{clip_id}/generate", response_model=GenerateMetadataOut)
async def generate_metadata(clip_id: str) -> GenerateMetadataOut:
    clip = await asyncio.to_thread(store.get_clip, clip_id)
    if clip is None:
        raise HTTPException(status_code=404, detail="Clip not found.")
    exports = await asyncio.to_thread(store.list_exports, clip_id)
    if not any(Path(item.path).is_file() for item in exports):
        raise HTTPException(
            status_code=409, detail="Export this clip before generating publishing metadata."
        )
    job = await asyncio.to_thread(store.get_job, clip.job_id)
    source = await asyncio.to_thread(store.get_source, job.source_id) if job else None
    if not job or not source:
        raise HTTPException(status_code=404, detail="Clip source is unavailable.")
    workspace = JobWorkspace(job.id)
    if not workspace.transcript.is_file():
        raise HTTPException(status_code=409, detail="The clip transcript is unavailable.")
    transcript = await asyncio.to_thread(Transcript.load, workspace.transcript)
    spoken_text = " ".join(
        word.text for word in transcript.words[clip.start_word : clip.end_word + 1]
    )
    settings = config.load()
    provider = build_provider(settings.active_provider, settings)
    system = (
        "Create factual social publishing metadata from only the supplied source title, channel, "
        "clip title, hook, reason, and transcript. Do not invent facts, reactions, claims, or "
        "context. Return only JSON with title, youtube_description, captions (keys: youtube, "
        "instagram, facebook, tiktok, x, linkedin), hashtags (5 to 20 strings without #), hook, "
        "category, thumbnail_keywords (up to 8), posting_time_category, and "
        "privacy (platform keys)."
    )
    user = json.dumps(
        {
            "source_title": source.title,
            "channel": source.channel or "",
            "clip_title": clip.title,
            "clip_hook": clip.hook,
            "clip_reason": clip.reason,
            "transcript": spoken_text,
        },
        ensure_ascii=False,
    )
    try:
        raw = await provider._complete(system, user, detection_config(settings))
        generated = extract_json_object(raw)
    except Exception as exc:
        log.warning("Metadata generation failed for clip %s (%s).", clip_id, type(exc).__name__)
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    captions = generated.get("captions") if isinstance(generated.get("captions"), dict) else {}
    hashtags = generated.get("hashtags") if isinstance(generated.get("hashtags"), list) else []
    privacy = generated.get("privacy") if isinstance(generated.get("privacy"), dict) else {}
    metadata = {
        "clip_id": clip_id,
        "title": str(generated.get("title") or clip.title)[:100],
        "youtube_description": str(generated.get("youtube_description") or "")[:5000],
        "captions": {
            key: str(value)[:5000]
            for key, value in captions.items()
            if key in {"youtube", "instagram", "facebook", "tiktok", "x", "linkedin"}
        },
        "hashtags": [str(tag).lstrip("#")[:60] for tag in hashtags[:20]],
        "hook": str(generated.get("hook") or clip.hook)[:500],
        "category": str(generated.get("category") or "")[:120],
        "thumbnail_keywords": [
            str(word)[:80] for word in generated.get("thumbnail_keywords", [])[:8]
        ],
        "posting_time_category": str(generated.get("posting_time_category") or "")[:120],
        "privacy": {
            key: str(value)
            for key, value in privacy.items()
            if key in {"youtube", "instagram", "facebook", "tiktok", "x", "linkedin"}
        },
        "approved": False,
    }
    saved = await asyncio.to_thread(store.save_clip_metadata, metadata)
    return GenerateMetadataOut(**saved)


@router.put("/metadata/{clip_id}", response_model=GenerateMetadataOut)
async def update_metadata(clip_id: str, payload: ClipMetadataIn) -> GenerateMetadataOut:
    if not await asyncio.to_thread(store.get_clip, clip_id):
        raise HTTPException(status_code=404, detail="Clip not found.")
    saved = await asyncio.to_thread(
        store.save_clip_metadata, {"clip_id": clip_id, **payload.model_dump()}
    )
    return GenerateMetadataOut(**saved)


def _new_publish_job(
    clip_id: str,
    export_id: str,
    account: dict[str, Any],
    metadata: dict[str, Any],
    schedule_time: str | None,
    *,
    dry_run: bool,
) -> dict[str, Any]:
    now = utcnow()
    return {
        "id": new_id(),
        "clip_id": clip_id,
        "export_id": export_id,
        "account_id": account["id"],
        "platform": account["platform"],
        "title": metadata["title"],
        "description": metadata.get("captions", {}).get(
            account["platform"], metadata.get("youtube_description", "")
        ),
        "hashtags_json": json.dumps(metadata.get("hashtags", [])),
        "schedule_time": schedule_time,
        "status": "dry_run" if dry_run else "queued",
        "provider_post_id": None,
        "error": None,
        "retry_count": 0,
        "created_at": now,
        "updated_at": now,
        "published_at": None,
        "idempotency_key": str(uuid.uuid4()),
        "approved": 1,
        "dry_run": int(dry_run),
    }


def _perform_publish(
    job: dict[str, Any], account: dict[str, Any], metadata: dict[str, Any], media_url: str
) -> None:
    try:
        response = zernio.create_post(
            media_url=media_url,
            account=account,
            metadata=metadata,
            schedule_time=job["schedule_time"],
            idempotency_key=job["idempotency_key"],
        )
        post = response.get("post", response.get("data", {}).get("post", {}))
        status = str(post.get("status", "scheduled" if job["schedule_time"] else "publishing"))
        post_id = post.get("_id") or post.get("id")
        if not post_id:
            raise ZernioError(
                "Zernio returned no post ID. Check the Zernio dashboard before retrying."
            )
        platform_rows = post.get("platforms", [])
        if platform_rows and platform_rows[0].get("status") in {"failed", "error"}:
            status = "failed"
            message = platform_rows[0].get("error") or "The platform rejected the post."
        else:
            message = None
        fields: dict[str, Any] = {"status": status, "provider_post_id": post_id, "error": message}
        if status == "published":
            fields["published_at"] = datetime.now(UTC).isoformat(timespec="seconds")
        store.update_publishing_job(job["id"], **fields)
    except ZernioError as exc:
        store.update_publishing_job(job["id"], status="failed", error=str(exc))


@router.post("/queue")
async def queue_publishing(payload: PublishQueueIn) -> dict[str, Any]:
    if payload.publish_now == bool(payload.schedule_time):
        raise HTTPException(
            status_code=400, detail="Choose exactly one: publish now or schedule for a time."
        )
    if payload.schedule_time and payload.schedule_time.tzinfo is None:
        raise HTTPException(status_code=400, detail="Schedule time must include a timezone offset.")
    if not payload.approved:
        raise HTTPException(
            status_code=400, detail="Review and approve the metadata before queueing."
        )
    export = await asyncio.to_thread(store.get_export, payload.export_id)
    if not export or not Path(export.path).is_file():
        raise HTTPException(status_code=404, detail="Exported video not found.")
    clip = await asyncio.to_thread(store.get_clip, export.clip_id)
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found.")
    metadata = await asyncio.to_thread(store.get_clip_metadata, clip.id)
    if not metadata or not metadata.get("approved"):
        raise HTTPException(
            status_code=400, detail="Save and approve the clip metadata before queueing."
        )
    if not payload.dry_run and not 5 <= len(metadata.get("hashtags", [])) <= 20:
        raise HTTPException(status_code=400, detail="Live posts require 5 to 20 reviewed hashtags.")
    accounts = []
    for account_id in dict.fromkeys(payload.account_ids):
        account = await asyncio.to_thread(store.get_social_account, account_id)
        if not account or not account["enabled"]:
            raise HTTPException(
                status_code=400, detail="One or more selected accounts are missing or disabled."
            )
        if not payload.dry_run and account["status"] != "connected":
            raise HTTPException(
                status_code=409,
                detail=f"{account['name']} is not verified as connected. Sync accounts first.",
            )
        accounts.append(account)
    if any(account["platform"] == "tiktok" for account in accounts):
        tiktok_privacy = metadata.get("privacy", {})
        if (
            not tiktok_privacy.get("tiktok_privacy_level")
            or not tiktok_privacy.get("tiktok_content_preview_confirmed")
            or not tiktok_privacy.get("tiktok_express_consent_given")
        ):
            raise HTTPException(
                status_code=400,
                detail=(
                    "TikTok publishing requires a selected privacy level, video preview "
                    "confirmation, and express consent."
                ),
            )
    schedule = payload.schedule_time.isoformat() if payload.schedule_time else None
    jobs = []
    for account in accounts:
        existing = await asyncio.to_thread(store.list_publishing_jobs, 1000, account["id"])
        duplicate = next(
            (
                row
                for row in existing
                if row["clip_id"] == clip.id
                and row["export_id"] == export.id
                and row["schedule_time"] == schedule
                and row["status"] != "dry_run"
            ),
            None,
        )
        if duplicate:
            detail = f"A post for {account['name']} already has status {duplicate['status']}." + (
                f" Retry job {duplicate['id']} to safely reuse its idempotency key."
                if duplicate["status"] == "failed"
                else ""
            )
            raise HTTPException(status_code=409, detail=detail)
        job = _new_publish_job(
            clip.id, export.id, account, metadata, schedule, dry_run=payload.dry_run
        )
        await asyncio.to_thread(store.create_publishing_job, job)
        jobs.append(job)
    if payload.dry_run:
        return {"jobs": await asyncio.to_thread(store.list_publishing_jobs, 100), "sent": False}
    try:
        media_url = await asyncio.to_thread(zernio.upload_video, Path(export.path))
    except ZernioError as exc:
        for job in jobs:
            await asyncio.to_thread(
                store.update_publishing_job, job["id"], status="failed", error=str(exc)
            )
        raise _http_error(exc) from exc
    for job, account in zip(jobs, accounts, strict=True):
        await asyncio.to_thread(_perform_publish, job, account, metadata, media_url)
    return {"jobs": await asyncio.to_thread(store.list_publishing_jobs, 100), "sent": True}


@router.get("/queue")
async def list_publish_jobs(account_id: str | None = None) -> list[dict[str, Any]]:
    return await asyncio.to_thread(store.list_publishing_jobs, 200, account_id)


@router.get("/accounts/{account_id}/history")
async def account_history(account_id: str) -> list[dict[str, Any]]:
    if not await asyncio.to_thread(store.get_social_account, account_id):
        raise HTTPException(status_code=404, detail="Account not found.")
    return await asyncio.to_thread(store.list_account_post_history, account_id)


@router.post("/accounts/{account_id}/sync-posts")
async def sync_account_posts(account_id: str) -> list[dict[str, Any]]:
    account = await asyncio.to_thread(store.get_social_account, account_id)
    if not account:
        raise HTTPException(status_code=404, detail="Account not found.")
    if account["status"] != "connected":
        raise HTTPException(
            status_code=409, detail="Reconnect this account before loading its posts."
        )
    try:
        return await asyncio.to_thread(zernio.sync_external_posts, account["zernio_account_id"])
    except ZernioError as exc:
        raise _http_error(exc) from exc


@router.post("/queue/{job_id}/retry")
async def retry_publishing(job_id: str) -> dict[str, Any]:
    job = await asyncio.to_thread(store.get_publishing_job, job_id)
    if not job or job["status"] != "failed" or job["dry_run"]:
        raise HTTPException(
            status_code=409, detail="Only failed live publishing jobs can be retried."
        )
    account = await asyncio.to_thread(store.get_social_account, job["account_id"])
    export = await asyncio.to_thread(store.get_export, job["export_id"])
    metadata = await asyncio.to_thread(store.get_clip_metadata, job["clip_id"])
    if not account or not export or not metadata or not metadata.get("approved"):
        raise HTTPException(
            status_code=409, detail="Account, export, or approved metadata is unavailable."
        )
    if account["status"] != "connected" or not account["enabled"]:
        raise HTTPException(
            status_code=409, detail="Reconnect and enable this account before retrying."
        )
    await asyncio.to_thread(
        store.update_publishing_job,
        job_id,
        status="queued",
        error=None,
        retry_count=job["retry_count"] + 1,
    )
    try:
        url = await asyncio.to_thread(zernio.upload_video, Path(export.path))
        await asyncio.to_thread(_perform_publish, job, account, metadata, url)
    except ZernioError as exc:
        await asyncio.to_thread(
            store.update_publishing_job, job_id, status="failed", error=str(exc)
        )
    return await asyncio.to_thread(store.get_publishing_job, job_id)


@router.post("/queue/refresh")
async def refresh_publish_statuses() -> list[dict[str, Any]]:
    jobs = await asyncio.to_thread(store.list_publishing_jobs, 200)
    analytics = await asyncio.to_thread(store.list_post_analytics, 1000)
    latest_metrics_at: dict[str, str] = {}
    for row in analytics:
        latest_metrics_at.setdefault(row["publishing_job_id"], row["fetched_at"])
    for job in jobs:
        if (
            job["status"] not in {"scheduled", "publishing", "queued", "published"}
            or not job["provider_post_id"]
        ):
            continue
        last_check = latest_metrics_at.get(job["id"], "")
        if last_check and last_check[:13] == datetime.now(UTC).isoformat(timespec="seconds")[:13]:
            continue
        try:
            result = await asyncio.to_thread(zernio.get_post, job["provider_post_id"])
            post = result.get("post", result.get("data", {}).get("post", result))
            status = str(post.get("status", job["status"]))
            fields: dict[str, Any] = {"status": status}
            if status == "published":
                fields["published_at"] = datetime.now(UTC).isoformat(timespec="seconds")
            await asyncio.to_thread(store.update_publishing_job, job["id"], **fields)
            metrics = _post_metrics(post)
            await asyncio.to_thread(
                store.save_post_analytics,
                job["id"],
                job["account_id"],
                job["provider_post_id"],
                metrics,
            )
        except ZernioError as exc:
            log.info("Could not refresh post status for job %s (%s).", job["id"], exc.status_code)
    return await asyncio.to_thread(store.list_publishing_jobs, 200)


@router.get("/analytics")
async def publishing_analytics() -> dict[str, Any]:
    rows = await asyncio.to_thread(store.list_post_analytics, 1000)
    latest: dict[str, dict[str, Any]] = {}
    for row in rows:
        latest.setdefault(row["publishing_job_id"], row)
    totals = {
        key: sum(row[key] or 0 for row in latest.values())
        for key in ("views", "likes", "comments", "shares", "reach", "watch_time_seconds")
    }
    tracked = sum(
        any(
            row[key] is not None
            for key in ("views", "likes", "comments", "shares", "reach", "watch_time_seconds")
        )
        for row in latest.values()
    )
    return {"totals": totals, "posts_tracked": tracked, "snapshots": rows}


@router.get("/automation/runs")
async def automation_runs() -> list[dict[str, Any]]:
    return await asyncio.to_thread(store.list_automation_runs, 100)
