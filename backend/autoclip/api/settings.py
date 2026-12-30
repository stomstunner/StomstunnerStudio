"""Settings, secrets, provider health, and system status."""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, HTTPException

from .. import config, models, system
from ..db import store
from ..providers import PROVIDERS, build_provider
from ..providers.base import DetectionConfig, ProviderStatus
from .schemas import ProviderStatusOut, SecretIn, SettingsIn, SettingsOut, SystemOut

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["settings"])


def _settings_out(settings: config.Settings) -> SettingsOut:
    payload = settings.model_dump(mode="json")
    return SettingsOut(
        active_provider=payload["active_provider"],
        providers=payload["providers"],
        whisper=payload["whisper"],
        clips=payload["clips"],
        ingest=payload["ingest"],
        export=payload["export"],
        automation=payload["automation"],
        insecure_secret_storage=payload["insecure_secret_storage"],
        keys_present={
            name: config.get_secret(name, settings) is not None for name in config.KEYED_PROVIDERS
        }
        | {config.HF_TOKEN_KEY: config.get_secret(config.HF_TOKEN_KEY, settings) is not None},
    )


@router.get("/settings", response_model=SettingsOut)
async def get_settings() -> SettingsOut:
    return _settings_out(config.load())


@router.put("/settings", response_model=SettingsOut)
async def put_settings(payload: SettingsIn) -> SettingsOut:
    """Merge a partial settings update and persist it."""
    settings = config.load()
    updates = payload.model_dump(exclude_none=True)

    if "active_provider" in updates:
        if updates["active_provider"] not in PROVIDERS:
            raise HTTPException(
                status_code=400,
                detail=f"Unknown provider. Choose one of: {', '.join(PROVIDERS)}.",
            )
        settings.active_provider = updates["active_provider"]

    for section in ("whisper", "clips", "ingest", "export", "automation"):
        if section in updates:
            current = getattr(settings, section)
            try:
                setattr(
                    settings,
                    section,
                    current.model_copy(update=updates[section]).model_validate(
                        current.model_dump() | updates[section]
                    ),
                )
            except Exception as exc:
                raise HTTPException(
                    status_code=400, detail=f"Invalid {section} settings: {exc}"
                ) from exc

    if settings.automation.enabled and settings.automation.mode == "auto_publish":
        if not settings.automation.rights_confirmed:
            raise HTTPException(
                status_code=400,
                detail=(
                    "Auto-publish requires automation enabled and an explicit rights confirmation."
                ),
            )
        if not settings.automation.account_ids:
            raise HTTPException(
                status_code=400,
                detail="Choose at least one connected account for auto-publishing.",
            )
        accounts = await asyncio.to_thread(store.list_social_accounts)
        by_id = {row["id"]: row for row in accounts}
        for account_id in settings.automation.account_ids:
            account = by_id.get(account_id)
            if not account or not account["enabled"] or account["status"] != "connected":
                raise HTTPException(
                    status_code=400,
                    detail="Auto-publish destinations must be connected and enabled.",
                )
            if account["platform"] == "tiktok":
                raise HTTPException(
                    status_code=400,
                    detail=(
                        "TikTok needs per-video preview and express consent; use review mode "
                        "for TikTok destinations."
                    ),
                )

    if "providers" in updates:
        for name, values in updates["providers"].items():
            if name not in PROVIDERS:
                raise HTTPException(
                    status_code=400,
                    detail=f"Unknown provider: {name}.",
                )
            if set(values) - {"model", "base_url"}:
                raise HTTPException(
                    status_code=400,
                    detail="Only model and base_url can be configured.",
                )
            if "base_url" in values:
                base_url = values["base_url"]
                if name not in {"openai", "ollama"}:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Custom endpoints are not supported for {name}.",
                    )
                if base_url is not None:
                    from urllib.parse import urlsplit

                    parsed = urlsplit(base_url.strip())
                    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
                        raise HTTPException(
                            status_code=400,
                            detail="Provider endpoint must be a valid http:// or https:// URL.",
                        )
                    values["base_url"] = base_url.strip().rstrip("/")
            provider_settings = settings.provider(name)
            try:
                settings.providers[name] = type(provider_settings).model_validate(
                    provider_settings.model_dump() | values
                )
            except Exception as exc:
                raise HTTPException(
                    status_code=400, detail=f"Invalid {name} settings: {exc}"
                ) from exc

    if settings.clips.min_duration_s >= settings.clips.max_duration_s:
        raise HTTPException(
            status_code=400, detail="Minimum clip length must be below the maximum."
        )

    config.save(settings)
    return _settings_out(settings)


@router.put("/settings/secrets", status_code=204)
async def put_secret(payload: SecretIn) -> None:
    """Store an API key or token. Values are write-only — never read back."""
    valid = (*config.KEYED_PROVIDERS, config.HF_TOKEN_KEY)
    if payload.key not in valid:
        raise HTTPException(
            status_code=400, detail=f"Unknown secret. Expected one of: {', '.join(valid)}"
        )
    if not payload.value.strip():
        raise HTTPException(status_code=400, detail="The value cannot be empty.")

    config.set_secret(payload.key, payload.value.strip())


@router.delete("/settings/secrets/{key}", status_code=204)
async def delete_secret(key: str) -> None:
    config.delete_secret(key)


@router.get("/providers/status", response_model=list[ProviderStatusOut])
async def providers_status() -> list[ProviderStatusOut]:
    """Live health for every provider, checked concurrently."""
    settings = config.load()

    async def check(name: str) -> ProviderStatusOut:
        provider_cls = PROVIDERS[name]
        has_key = (
            config.get_secret(name, settings) is not None if provider_cls.requires_key else True
        )
        try:
            provider = build_provider(name, settings)
            status: ProviderStatus = await provider.health_check()
        except Exception as exc:
            status = ProviderStatus(name=name, available=False, detail=str(exc)[:200])

        return ProviderStatusOut(
            name=name,
            available=status.available,
            detail=status.detail,
            models=status.models,
            requires_key=provider_cls.requires_key,
            has_key=has_key,
        )

    return list(await asyncio.gather(*(check(name) for name in PROVIDERS)))


@router.post("/providers/test")
async def test_active_provider() -> dict[str, str | bool]:
    """Send a tiny user-triggered completion through the selected route."""
    settings = config.load()
    provider_name = settings.active_provider
    model = settings.provider(provider_name).model
    try:
        provider = build_provider(provider_name, settings)
        await asyncio.wait_for(
            provider._complete(
                'Return only the JSON object {"ok":true}.',
                "Check that this model route can complete a request.",
                DetectionConfig(language=settings.whisper.language),
            ),
            timeout=30,
        )
    except Exception as exc:
        return {
            "ok": False,
            "provider": provider_name,
            "model": model,
            "detail": str(exc)[:400],
        }
    return {
        "ok": True,
        "provider": provider_name,
        "model": model,
        "detail": "Test request completed successfully.",
    }


@router.get("/system", response_model=SystemOut)
async def system_status() -> SystemOut:
    report = await asyncio.to_thread(system.refresh)
    return SystemOut(
        ready=report.ready,
        python_version=report.python_version,
        platform=report.platform,
        ffmpeg_version=report.ffmpeg.version,
        has_libass=report.ffmpeg.has_libass,
        nvenc_works=report.ffmpeg.nvenc_works,
        accel=report.gpu.accel,
        gpu_name=report.gpu.name,
        compute_type=report.gpu.compute_type,
        diarization_available=report.deps.whisperx,
    )


@router.post("/system/models", status_code=204)
async def fetch_models() -> None:
    """Download any missing ML model bundles."""
    for key in models.MODELS:
        if not models.is_available(key):
            try:
                await asyncio.to_thread(models.ensure, key)
            except models.ModelDownloadError as exc:
                raise HTTPException(status_code=502, detail=str(exc)) from exc
