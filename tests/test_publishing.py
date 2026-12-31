"""Local publishing contract: account verification, approval and dry-run safety."""

from __future__ import annotations

import json
from collections.abc import Iterator

import pytest
from autoclip import app as app_module
from autoclip.app import create_app
from autoclip.db import store
from autoclip.db.models import Clip, Export, Job, Source, new_id
from autoclip.pipeline.runner import JobWorkspace
from autoclip.pipeline.transcript import Transcript, Word
from fastapi.testclient import TestClient


@pytest.fixture
def client(stomstunnerstudio_home, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv(app_module.ENV_NO_WORKER, "1")
    with TestClient(create_app()) as test_client:
        yield test_client


@pytest.fixture
def export_clip(tmp_path) -> tuple[Clip, Export]:
    source = store.create_source(
        Source(id=new_id(), type="upload", path="source.mp4", title="Known title")
    )
    job = store.create_job(Job(id=new_id(), source_id=source.id, status="done"))
    clip = Clip(
        id=new_id(),
        job_id=job.id,
        start_s=0,
        end_s=30,
        start_word=0,
        end_word=2,
        title="Known clip",
        hook="Known hook",
    )
    store.replace_clips(job.id, [clip])
    video = tmp_path / "reviewed.mp4"
    video.write_bytes(b"not a real video; publishing dry runs must not inspect media")
    export = Export(id=new_id(), clip_id=clip.id, path=str(video), size_bytes=video.stat().st_size)
    store.create_export(export)
    return clip, export


def test_add_account_is_unverified_until_zernio_sync(client: TestClient) -> None:
    response = client.post(
        "/api/publishing/accounts",
        json={
            "platform": "youtube",
            "name": "Channel",
            "username": "channel",
            "zernio_account_id": "remote-123",
            "zernio_profile_id": "profile-123",
        },
    )
    assert response.status_code == 201
    assert response.json()["status"] == "unverified"
    assert response.json()["enabled"] is True


def test_dry_run_persists_jobs_but_sends_nothing(
    client: TestClient,
    export_clip: tuple[Clip, Export],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from autoclip import publishing

    clip, export = export_clip
    account = {
        "id": new_id(),
        "platform": "instagram",
        "name": "IG",
        "username": "ig",
        "zernio_account_id": "real-account-id",
        "zernio_profile_id": "profile-id",
        "enabled": 1,
        "status": "unverified",
        "created_at": "now",
        "updated_at": "now",
    }
    store.save_social_account(account)
    store.save_clip_metadata(
        {
            "clip_id": clip.id,
            "title": "Reviewed title",
            "youtube_description": "Description",
            "captions": {"instagram": "Caption"},
            "hashtags": ["clip"],
            "approved": True,
        }
    )

    def no_upload(_path):
        pytest.fail("dry-run must never upload media or send a post")

    monkeypatch.setattr(publishing, "upload_video", no_upload)
    response = client.post(
        "/api/publishing/queue",
        json={
            "export_id": export.id,
            "account_ids": [account["id"]],
            "publish_now": True,
            "dry_run": True,
            "approved": True,
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["sent"] is False
    assert response.json()["jobs"][0]["status"] == "dry_run"
    assert response.json()["jobs"][0]["provider_post_id"] is None


def test_live_publish_requires_verified_account_and_saved_approval(
    client: TestClient,
    export_clip: tuple[Clip, Export],
) -> None:
    clip, export = export_clip
    account = {
        "id": new_id(),
        "platform": "youtube",
        "name": "YT",
        "username": "yt",
        "zernio_account_id": "remote-id",
        "zernio_profile_id": "profile-id",
        "enabled": 1,
        "status": "unverified",
        "created_at": "now",
        "updated_at": "now",
    }
    store.save_social_account(account)
    store.save_clip_metadata(
        {
            "clip_id": clip.id,
            "title": "Title",
            "hashtags": ["one", "two", "three", "four", "five"],
            "approved": True,
        }
    )
    response = client.post(
        "/api/publishing/queue",
        json={
            "export_id": export.id,
            "account_ids": [account["id"]],
            "publish_now": True,
            "approved": True,
            "dry_run": False,
        },
    )
    assert response.status_code == 409
    assert "verified as connected" in response.json()["detail"]


def test_metadata_response_never_contains_publishing_secret(client: TestClient) -> None:
    response = client.get("/api/publishing/status")
    assert response.status_code == 200
    assert "value" not in response.json()
    assert "key" not in response.json()


def test_zernio_key_is_only_saved_to_keyring(
    client: TestClient, fake_keyring, stomstunnerstudio_home
) -> None:
    secret = "zernio-test-secret"
    response = client.put("/api/publishing/key", json={"value": secret})
    assert response.status_code == 204
    assert fake_keyring.store[("stomstunnerstudio", "zernio")] == secret
    config_file = stomstunnerstudio_home / "config.json"
    assert not config_file.exists() or secret not in config_file.read_text(encoding="utf-8")
    assert secret not in json.dumps(client.get("/api/publishing/status").json())


def test_account_can_be_removed_before_it_has_history(client: TestClient) -> None:
    account = client.post(
        "/api/publishing/accounts",
        json={
            "platform": "x",
            "name": "X account",
            "zernio_account_id": "x-id",
        },
    ).json()
    assert client.delete(f"/api/publishing/accounts/{account['id']}").status_code == 204
    assert client.get("/api/publishing/accounts").json() == []


def test_sync_marks_only_remote_accounts_connected(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from autoclip import publishing

    monkeypatch.setattr(
        publishing,
        "list_accounts",
        lambda: [
            {
                "id": "remote-youtube",
                "platform": "youtube",
                "username": "channel",
                "displayName": "Real channel",
                "profileId": {"id": "profile-real"},
                "isActive": True,
            }
        ],
    )
    result = client.post("/api/publishing/accounts/sync")
    assert result.status_code == 200
    assert result.json()[0]["status"] == "connected"
    assert result.json()[0]["zernio_account_id"] == "remote-youtube"


def test_generate_metadata_uses_clip_transcript_and_is_unapproved(
    client: TestClient,
    export_clip: tuple[Clip, Export],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from autoclip.api import publishing as publishing_api

    clip, _ = export_clip
    job = store.get_job(clip.job_id)
    transcript = Transcript(words=[Word("A", 0, 0.5), Word("true", 0.5, 1), Word("fact.", 1, 1.5)])
    transcript.save(JobWorkspace(job.id).transcript)

    class MockProvider:
        async def _complete(self, _system, user, _config):
            assert "true fact" in user
            return (
                '{"title":"Accurate title","youtube_description":"Description",'
                '"captions":{"instagram":"Caption"},"hashtags":["one","two","three","four","five"],'
                '"hook":"Short hook","thumbnail_keywords":["detail"]}'
            )

    monkeypatch.setattr(publishing_api, "build_provider", lambda *_args: MockProvider())
    response = client.post(f"/api/publishing/metadata/{clip.id}/generate")
    assert response.status_code == 200, response.text
    assert response.json()["title"] == "Accurate title"
    assert response.json()["approved"] is False
    assert response.json()["captions"]["instagram"] == "Caption"


def test_live_publish_is_idempotent_and_retry_reuses_remote_key(
    client: TestClient,
    export_clip: tuple[Clip, Export],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from autoclip import publishing

    clip, export = export_clip
    account = {
        "id": new_id(),
        "platform": "instagram",
        "name": "IG",
        "username": "ig",
        "zernio_account_id": "remote-account",
        "zernio_profile_id": "profile",
        "enabled": 1,
        "status": "connected",
        "created_at": "now",
        "updated_at": "now",
    }
    store.save_social_account(account)
    store.save_clip_metadata(
        {
            "clip_id": clip.id,
            "title": "Approved",
            "captions": {"instagram": "Caption"},
            "hashtags": ["one", "two", "three", "four", "five"],
            "approved": True,
        }
    )
    monkeypatch.setattr(
        publishing, "upload_video", lambda _path: "https://media.zernio.com/test.mp4"
    )
    keys = []

    def create_post(**kwargs):
        keys.append(kwargs["idempotency_key"])
        if len(keys) == 1:
            raise publishing.ZernioError("temporary failure")
        return {"post": {"_id": "remote-post", "status": "scheduled"}}

    monkeypatch.setattr(publishing, "create_post", create_post)
    payload = {
        "export_id": export.id,
        "account_ids": [account["id"]],
        "publish_now": True,
        "approved": True,
    }
    response = client.post("/api/publishing/queue", json=payload)
    assert response.status_code == 200
    failed_job = response.json()["jobs"][0]
    assert failed_job["status"] == "failed"

    retried = client.post(f"/api/publishing/queue/{failed_job['id']}/retry")
    assert retried.status_code == 200, retried.text
    assert retried.json()["status"] == "scheduled"
    assert keys[0] == keys[1]

    duplicate = client.post("/api/publishing/queue", json=payload)
    assert duplicate.status_code == 409
    assert len(keys) == 2


def test_provider_analytics_normalizes_nested_metric_names() -> None:
    from autoclip.api.publishing import _post_metrics

    assert _post_metrics(
        {"data": {"statistics": {"viewCount": "1200", "like_count": 12, "comments": 3}}}
    ) == {"views": 1200, "likes": 12, "comments": 3}


def test_analytics_endpoint_starts_empty(client: TestClient) -> None:
    response = client.get("/api/publishing/analytics")

    assert response.status_code == 200
    assert response.json()["posts_tracked"] == 0
    assert response.json()["totals"]["views"] == 0


def test_auto_publish_requires_rights_and_destinations(client: TestClient) -> None:
    missing_rights = client.put(
        "/api/settings",
        json={
            "automation": {
                "enabled": True,
                "mode": "auto_publish",
                "rights_confirmed": False,
                "account_ids": ["channel-id"],
            }
        },
    )
    assert missing_rights.status_code == 400

    missing_destination = client.put(
        "/api/settings",
        json={
            "automation": {
                "enabled": True,
                "mode": "auto_publish",
                "rights_confirmed": True,
                "account_ids": [],
            }
        },
    )
    assert missing_destination.status_code == 400
