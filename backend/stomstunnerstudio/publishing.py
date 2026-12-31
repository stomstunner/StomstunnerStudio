"""Zernio account and publishing API client.

The API key is read from the OS keyring for each operation and is never part
of a request or response model.
"""

from __future__ import annotations

import mimetypes
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx

from .config import get_secret

API_ROOT = "https://zernio.com/api/v1"
SUPPORTED_PLATFORMS = {"youtube", "instagram", "facebook", "tiktok", "x", "linkedin"}


class ZernioError(RuntimeError):
    def __init__(self, message: str, status_code: int = 0):
        super().__init__(message)
        self.status_code = status_code


def _headers() -> dict[str, str]:
    key = get_secret("zernio")
    if not key:
        raise ZernioError("Add a Zernio API key in Publishing settings.", 401)
    return {"Authorization": f"Bearer {key}"}


def _request(method: str, path: str, **kwargs: Any) -> dict[str, Any]:
    headers = {**_headers(), **kwargs.pop("headers", {})}
    try:
        response = httpx.request(method, f"{API_ROOT}{path}", headers=headers, timeout=45, **kwargs)
    except httpx.HTTPError as exc:
        raise ZernioError(f"Could not reach Zernio ({type(exc).__name__}).") from exc
    if response.is_error:
        # API bodies can include account/provider details; keep this concise and
        # never echo request headers or credentials into the local job history.
        try:
            payload = response.json()
            message = payload.get("error") or payload.get("message")
        except (ValueError, AttributeError):
            message = None
        raise ZernioError(
            str(message or f"Zernio returned HTTP {response.status_code}."), response.status_code
        )
    try:
        payload = response.json()
    except ValueError:
        return {}
    return payload if isinstance(payload, dict) else {"data": payload}


def list_profiles() -> list[dict[str, Any]]:
    payload = _request("GET", "/profiles")
    return payload.get("profiles", payload.get("data", []))


def list_accounts() -> list[dict[str, Any]]:
    payload = _request("GET", "/accounts")
    return payload.get("accounts", payload.get("data", []))


def connect_url(platform: str, profile_id: str) -> str:
    if platform not in SUPPORTED_PLATFORMS:
        raise ZernioError("Unsupported social platform.", 400)
    payload = _request("GET", f"/connect/{quote(platform)}", params={"profileId": profile_id})
    url = payload.get("authUrl") or payload.get("url")
    if not url or not str(url).startswith("https://"):
        raise ZernioError("Zernio did not return a valid OAuth URL.")
    return str(url)


def upload_video(path: Path) -> str:
    size = path.stat().st_size
    presigned = _request(
        "POST",
        "/media/presign",
        json={
            "filename": path.name,
            "contentType": mimetypes.guess_type(path.name)[0] or "video/mp4",
            "size": size,
        },
    )
    upload_url, public_url = presigned.get("uploadUrl"), presigned.get("publicUrl")
    if not upload_url or not public_url:
        raise ZernioError("Zernio did not return an upload URL.")
    try:
        with path.open("rb") as media:
            response = httpx.put(
                upload_url, content=media, headers={"Content-Type": "video/mp4"}, timeout=900
            )
        response.raise_for_status()
    except (OSError, httpx.HTTPError) as exc:
        raise ZernioError(f"Video upload failed ({type(exc).__name__}).") from exc
    return str(public_url)


def create_post(
    *,
    media_url: str,
    account: dict[str, Any],
    metadata: dict[str, Any],
    schedule_time: str | None,
    idempotency_key: str,
) -> dict[str, Any]:
    platform = account["platform"]
    remote_platform = "twitter" if platform == "x" else platform
    captions = metadata.get("captions", {})
    caption = captions.get(platform) or metadata.get("hook") or metadata["title"]
    tags = " ".join(f"#{tag.lstrip('#')}" for tag in metadata.get("hashtags", []))
    if tags and tags not in caption:
        caption = f"{caption.rstrip()}\n\n{tags}"
    platform_entry: dict[str, Any] = {
        "platform": remote_platform,
        "accountId": account["zernio_account_id"],
        "customContent": caption,
    }
    if platform == "youtube":
        description = metadata.get("youtube_description") or caption
        if tags and tags not in description:
            description = f"{description.rstrip()}\n\n{tags}"
        platform_entry["customContent"] = description
        platform_entry["platformSpecificData"] = {
            "title": metadata["title"][:100],
            "visibility": metadata.get("privacy", {}).get("youtube", "unlisted"),
            "madeForKids": False,
        }
    body: dict[str, Any] = {
        "content": caption,
        "mediaItems": [{"url": media_url, "type": "video"}],
        "platforms": [platform_entry],
        "timezone": "Asia/Kolkata",
    }
    if platform == "tiktok":
        privacy = metadata.get("privacy", {})
        body["tiktokSettings"] = {
            "privacy_level": privacy.get("tiktok_privacy_level"),
            "allow_comment": True,
            "allow_duet": True,
            "allow_stitch": True,
            "content_preview_confirmed": privacy.get("tiktok_content_preview_confirmed") is True,
            "express_consent_given": privacy.get("tiktok_express_consent_given") is True,
        }
    if schedule_time:
        body["scheduledFor"] = schedule_time
    else:
        body["publishNow"] = True
    return _request(
        "POST",
        "/posts",
        json=body,
        headers={**_headers(), "Idempotency-Key": idempotency_key},
    )


def get_post(post_id: str) -> dict[str, Any]:
    return _request("GET", f"/posts/{quote(post_id, safe='')}")


def sync_external_posts(account_id: str) -> list[dict[str, Any]]:
    """Ask Zernio to refresh recent posts published directly on the platform."""
    payload = _request("POST", "/posts/sync-external", json={"accountId": account_id})
    posts = payload.get("posts", payload.get("data", {}).get("posts", []))
    return posts if isinstance(posts, list) else []
