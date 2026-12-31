"""Fast, deterministic checks for rendered exports."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from . import export, ffmpeg


def inspect_export(path: Path, ratio: str, expect_audio: bool) -> dict[str, Any]:
    if not path.is_file() or path.stat().st_size < 1024:
        return {
            "status": "failed",
            "checks": [
                {"name": "file", "passed": False, "detail": "Export is missing or too small."}
            ],
        }
    try:
        media = ffmpeg.probe(path)
    except Exception as exc:
        return {
            "status": "failed",
            "checks": [
                {
                    "name": "decode",
                    "passed": False,
                    "detail": f"ffprobe could not read this export ({type(exc).__name__}).",
                }
            ],
        }

    checks: list[dict[str, Any]] = []
    checks.append(
        {
            "name": "video_stream",
            "passed": media.has_video,
            "detail": "Video stream is present." if media.has_video else "No video stream found.",
        }
    )
    checks.append(
        {
            "name": "duration",
            "passed": media.duration_s > 0,
            "detail": f"{media.duration_s:.2f} seconds",
        }
    )
    target_w, target_h = export.ratio_dimensions(ratio)
    has_dimensions = bool(media.width and media.height)
    ratio_ok = has_dimensions and abs((media.width / media.height) - (target_w / target_h)) < 0.025
    enough_pixels = has_dimensions and min(media.width, media.height) >= 640
    checks.append(
        {
            "name": "aspect_ratio",
            "passed": bool(ratio_ok),
            "detail": f"{media.width or 0}×{media.height or 0}; expected {ratio}",
        }
    )
    checks.append(
        {
            "name": "resolution",
            "passed": bool(enough_pixels),
            "detail": "Resolution is suitable for social video."
            if enough_pixels
            else "Resolution is below 640 pixels on the short side.",
        }
    )
    audio_ok = media.has_audio or not expect_audio
    checks.append(
        {
            "name": "audio",
            "passed": audio_ok,
            "detail": "Audio stream is present."
            if media.has_audio
            else (
                "No audio stream; source was silent."
                if not expect_audio
                else "Source audio was expected but output has no audio stream."
            ),
        }
    )
    return {
        "status": "passed" if all(item["passed"] for item in checks) else "review",
        "duration_s": round(media.duration_s, 3),
        "width": media.width,
        "height": media.height,
        "has_audio": media.has_audio,
        "size_bytes": path.stat().st_size,
        "checks": checks,
    }
