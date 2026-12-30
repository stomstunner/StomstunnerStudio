"""Saved video creation presets."""

from __future__ import annotations

import asyncio
import sqlite3

from fastapi import APIRouter, HTTPException

from ..db import store
from ..db.models import new_id
from .schemas import VideoPresetIn, VideoPresetOut

router = APIRouter(prefix="/api/presets", tags=["presets"])


@router.get("", response_model=list[VideoPresetOut])
async def list_presets() -> list[VideoPresetOut]:
    return await asyncio.to_thread(store.list_video_presets)


@router.post("", response_model=VideoPresetOut, status_code=201)
async def create_preset(payload: VideoPresetIn) -> VideoPresetOut:
    try:
        row = await asyncio.to_thread(
            store.create_video_preset,
            new_id(),
            payload.name,
            payload.settings.model_dump(exclude_none=True),
        )
    except sqlite3.IntegrityError as exc:
        raise HTTPException(
            status_code=409, detail="A preset with this name already exists."
        ) from exc
    return VideoPresetOut(**row)


@router.delete("/{preset_id}", status_code=204)
async def delete_preset(preset_id: str) -> None:
    deleted = await asyncio.to_thread(store.delete_video_preset, preset_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Preset not found.")
