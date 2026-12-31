from __future__ import annotations

from types import SimpleNamespace

import pytest

from autoclip import automation, config
from autoclip.api import publishing as publishing_api
from autoclip.api.schemas import GenerateMetadataOut


def _metadata(category: str = "Education") -> GenerateMetadataOut:
    return GenerateMetadataOut(
        clip_id="clip-1",
        updated_at="now",
        title="A useful clip",
        category=category,
        hashtags=["one", "two", "three", "four", "five"],
    )


def _wire_eligible_clip(monkeypatch: pytest.MonkeyPatch, metadata: GenerateMetadataOut) -> list:
    monkeypatch.setattr(automation.store, "list_clips", lambda _job_id: [SimpleNamespace(id="clip-1", title="Clip")])
    monkeypatch.setattr(automation.store, "list_exports", lambda _clip_id: [SimpleNamespace(id="export-1", path="clip.mp4")])
    monkeypatch.setattr(automation.store, "get_export_quality", lambda _export_id: {"status": "passed"})
    monkeypatch.setattr(automation.store, "save_clip_metadata", lambda _metadata: None)
    monkeypatch.setattr(automation.store, "save_automation_run", lambda *_args: None)
    queued = []

    async def generate(_clip_id: str) -> GenerateMetadataOut:
        return metadata

    async def queue(payload) -> None:
        queued.append(payload)

    monkeypatch.setattr(publishing_api, "generate_metadata", generate)
    monkeypatch.setattr(publishing_api, "queue_publishing", queue)
    return queued


@pytest.mark.asyncio
async def test_category_routing_uses_case_insensitive_metadata_match(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    policy = config.AutomationSettings(
        enabled=True,
        mode="auto_publish",
        account_ids=["default-account"],
        routing_mode="match_category",
        category_routes={"education": ["education-channel", "education-page"]},
        rights_confirmed=True,
    )
    monkeypatch.setattr(automation.config, "load", lambda: config.Settings(automation=policy))
    queued = _wire_eligible_clip(monkeypatch, _metadata("Education"))

    await automation.on_job_complete("job-1")

    assert queued[0].account_ids == ["education-channel", "education-page"]


@pytest.mark.asyncio
async def test_random_routing_chooses_one_selected_destination(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    policy = config.AutomationSettings(
        enabled=True,
        mode="auto_publish",
        account_ids=["first", "second", "third"],
        routing_mode="random_one",
        rights_confirmed=True,
    )
    monkeypatch.setattr(automation.config, "load", lambda: config.Settings(automation=policy))
    monkeypatch.setattr(automation.random, "choice", lambda choices: choices[1])
    queued = _wire_eligible_clip(monkeypatch, _metadata())

    await automation.on_job_complete("job-1")

    assert queued[0].account_ids == ["second"]


@pytest.mark.asyncio
async def test_category_routing_falls_back_to_default_destinations(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    policy = config.AutomationSettings(
        enabled=True,
        mode="auto_publish",
        account_ids=["default-account"],
        routing_mode="match_category",
        category_routes={"gaming": ["game-channel"]},
        rights_confirmed=True,
    )
    monkeypatch.setattr(automation.config, "load", lambda: config.Settings(automation=policy))
    queued = _wire_eligible_clip(monkeypatch, _metadata("Education"))

    await automation.on_job_complete("job-1")

    assert queued[0].account_ids == ["default-account"]
