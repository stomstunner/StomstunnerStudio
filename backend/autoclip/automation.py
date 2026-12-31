"""Opt-in post-processing and social distribution after a video job finishes."""

from __future__ import annotations

import asyncio
import logging
import random

from . import config
from .db import store

log = logging.getLogger(__name__)


async def on_job_complete(job_id: str) -> None:
    policy = config.load().automation
    if not policy.enabled:
        return

    # Import the API service lazily: publishing imports the pipeline runner for
    # workspace paths, so importing it at module load time would form a cycle.
    from .api.publishing import generate_metadata, queue_publishing
    from .api.schemas import PublishQueueIn

    for clip in await asyncio.to_thread(store.list_clips, job_id):
        exports = await asyncio.to_thread(store.list_exports, clip.id)
        export_record = next((item for item in exports if item.path), None)
        if not export_record:
            log.info("Automation skipped clip %s: no export was created.", clip.id)
            await asyncio.to_thread(
                store.save_automation_run, job_id, clip.id, "skipped", "No export was created."
            )
            continue
        quality = await asyncio.to_thread(store.get_export_quality, export_record.id)
        if quality and quality.get("status") == "failed":
            log.warning("Automation skipped clip %s: export failed technical validation.", clip.id)
            await asyncio.to_thread(
                store.save_automation_run,
                job_id,
                clip.id,
                "quality_failed",
                "Export file could not be read by the quality checker.",
            )
            continue
        try:
            metadata = await generate_metadata(clip.id)
            if policy.mode != "auto_publish":
                log.info("Automation prepared metadata for clip %s; review is required.", clip.id)
                await asyncio.to_thread(
                    store.save_automation_run,
                    job_id,
                    clip.id,
                    "review_ready",
                    "Metadata generated. Review and approve before publishing.",
                )
                continue
            destinations = list(policy.account_ids)
            if policy.routing_mode == "random_one" and destinations:
                destinations = [random.choice(destinations)]
            elif policy.routing_mode == "match_category":
                category = str(metadata.category or "").strip().casefold()
                matched = next(
                    (
                        account_ids
                        for rule, account_ids in policy.category_routes.items()
                        if rule.strip().casefold() == category
                    ),
                    None,
                )
                if matched is not None:
                    destinations = list(matched)
            if not policy.rights_confirmed or not destinations:
                log.warning(
                    "Auto-publish skipped clip %s: rights or destinations are missing.", clip.id
                )
                await asyncio.to_thread(
                    store.save_automation_run,
                    job_id,
                    clip.id,
                    "needs_setup",
                    "Confirm source rights and select at least one destination account.",
                )
                continue
            if not quality or quality.get("status") != "passed":
                log.warning("Auto-publish skipped clip %s: export needs a quality review.", clip.id)
                await asyncio.to_thread(
                    store.save_automation_run,
                    job_id,
                    clip.id,
                    "quality_review",
                    "Export needs manual review before it can be auto-published.",
                )
                continue
            if not 5 <= len(metadata.hashtags) <= 20:
                log.warning(
                    "Auto-publish skipped clip %s: generated metadata needs hashtag review.",
                    clip.id,
                )
                await asyncio.to_thread(
                    store.save_automation_run,
                    job_id,
                    clip.id,
                    "metadata_review",
                    "Generated metadata does not have the required 5 to 20 hashtags.",
                )
                continue
            await asyncio.to_thread(
                store.save_clip_metadata, {**metadata.model_dump(), "approved": True}
            )
            await queue_publishing(
                PublishQueueIn(
                    export_id=export_record.id,
                    account_ids=destinations,
                    publish_now=True,
                    dry_run=False,
                    approved=True,
                )
            )
            log.info(
                "Auto-publish queued clip %s to %d destinations.", clip.id, len(destinations)
            )
            await asyncio.to_thread(
                store.save_automation_run,
                job_id,
                clip.id,
                "publishing",
                f"Submitted to {len(destinations)} connected destination(s).",
            )
        except Exception as exc:
            # Automation should never turn a successfully rendered source job
            # into a failed edit; retain details in local logs for diagnosis.
            log.exception("Automation failed for clip %s (%s).", clip.id, type(exc).__name__)
            await asyncio.to_thread(
                store.save_automation_run,
                job_id,
                clip.id,
                "failed",
                f"Automation could not complete ({type(exc).__name__}). "
                "Check configuration and logs.",
            )
