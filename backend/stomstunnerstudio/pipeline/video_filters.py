"""Curated, lightweight color looks shared by the editor and FFmpeg export."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class VideoLook:
    key: str
    label: str
    description: str
    ffmpeg: str
    css: str


VIDEO_LOOKS = (
    VideoLook("original", "Original", "Keep the source colors unchanged.", "", "none"),
    VideoLook(
        "gaming_pop",
        "Gaming Pop",
        "Punchy color and contrast for gameplay and reactions.",
        "eq=contrast=1.12:saturation=1.32:brightness=0.01",
        "contrast(1.12) saturate(1.32)",
    ),
    VideoLook(
        "cinematic",
        "Cinematic",
        "Deeper shadows, controlled color, and a film-like finish.",
        "eq=contrast=1.12:saturation=0.88:brightness=-0.015,vignette=PI/5",
        "contrast(1.12) saturate(.88) brightness(.98)",
    ),
    VideoLook(
        "romantic_warm",
        "Warm Romance",
        "Soft warm tone for people, travel, and romantic edits.",
        "colorbalance=rs=.04:gs=.015:bs=-.025,eq=saturation=1.08:contrast=1.03",
        "sepia(.16) saturate(1.08) contrast(1.03)",
    ),
    VideoLook(
        "crisp_hd",
        "Crisp HD",
        "Subtle sharpening and clean contrast; does not invent resolution.",
        "eq=contrast=1.06:saturation=1.04,unsharp=5:5:0.55:5:5:0.0",
        "contrast(1.06) saturate(1.04)",
    ),
    VideoLook(
        "pro_clean",
        "Professional Clean",
        "Natural skin tones with restrained contrast and saturation.",
        "eq=contrast=1.035:saturation=0.98:brightness=0.005",
        "contrast(1.035) saturate(.98) brightness(1.005)",
    ),
    VideoLook(
        "neon",
        "Neon",
        "Cool, vivid color for tech and gaming footage.",
        "colorbalance=rs=-.025:bs=.04,eq=contrast=1.12:saturation=1.35",
        "hue(12deg) contrast(1.12) saturate(1.35)",
    ),
    VideoLook(
        "vintage_film",
        "Vintage Film",
        "Warm faded color with a gentle film-style finish.",
        "colorbalance=rs=.035:gs=.01:bs=-.025,eq=contrast=0.94:saturation=0.78:brightness=0.025",
        "sepia(.22) contrast(.94) saturate(.78) brightness(1.025)",
    ),
    VideoLook(
        "moody",
        "Moody Contrast",
        "Cooler shadows and stronger contrast for dramatic scenes.",
        "colorbalance=bs=.055:gs=.012:rs=-.035:bh=.025:gh=.008:rh=-.018,eq=contrast=1.22:saturation=0.82:gamma=.94:brightness=-0.025",
        "hue(-14deg) contrast(1.22) saturate(.82) brightness(.94)",
    ),
    VideoLook(
        "golden_hour",
        "Golden Hour",
        "A gentle golden lift for warm, bright lifestyle footage.",
        "colorbalance=rs=.07:gs=.035:bs=-.07:rh=.055:gh=.025:bh=-.055,eq=brightness=0.035:saturation=1.18:contrast=1.06",
        "sepia(.26) saturate(1.18) brightness(1.05) contrast(1.06)",
    ),
    VideoLook(
        "mono_drama",
        "Mono Drama",
        "Black and white with crisp contrast.",
        "hue=s=0,eq=contrast=1.12",
        "grayscale(1) contrast(1.12)",
    ),
    VideoLook(
        "blue_steel",
        "Blue Steel",
        "Cool blue shadows and neutral, readable highlights.",
        "colorbalance=rs=-.025:gs=.005:bs=.055:rh=-.015:gh=.005:bh=.025,eq=contrast=1.1:saturation=1.08",
        "hue(-8deg) contrast(1.1) saturate(1.08)",
    ),
    VideoLook(
        "crimson_arena",
        "Crimson Arena",
        "Red-leaning shadows and bold contrast for action footage.",
        "colorbalance=rs=.105:gs=-.045:bs=-.055:rh=.08:gh=-.025:bh=-.04,"
        "eq=contrast=1.24:saturation=1.28:gamma=.96",
        "hue(7deg) contrast(1.24) saturate(1.28) sepia(.08)",
    ),
    VideoLook(
        "teal_orange",
        "Teal & Orange",
        "Cool shadows with gently warm highlights.",
        "colorbalance=rs=.045:gs=.012:bs=-.055:rm=-.035:gm=.012:bm=.055:rh=.07:gh=.018:bh=-.018,eq=contrast=1.16:saturation=1.22",
        "sepia(.16) hue(-10deg) contrast(1.16) saturate(1.22)",
    ),
    VideoLook(
        "night_ops",
        "Night Ops",
        "Lifts darker gameplay while keeping a cool, controlled palette.",
        "colorbalance=rs=-.045:gs=.018:bs=.09:rh=-.018:gh=.012:bh=.065,eq=gamma=1.22:contrast=1.2:saturation=1.16:brightness=.045",
        "hue(-16deg) brightness(1.08) contrast(1.22) saturate(1.16)",
    ),
    VideoLook(
        "esports_hdr",
        "Esports HDR",
        "A vivid contrast and detail pass for competitive gameplay.",
        "eq=contrast=1.28:saturation=1.38:gamma=.92:brightness=.012,unsharp=7:7:0.75:5:5:0.0",
        "contrast(1.28) saturate(1.38) brightness(1.012)",
    ),
    VideoLook(
        "high_voltage",
        "High Voltage",
        "Electric cool tones with a controlled magenta accent.",
        "colorbalance=rs=.055:gs=-.055:bs=.105:rm=.025:gm=-.035:bm=.075:rh=.045:gh=-.018:bh=.08,eq=contrast=1.24:saturation=1.42:gamma=.95",
        "hue(22deg) contrast(1.24) saturate(1.42)",
    ),
)

LOOK_BY_KEY = {look.key: look for look in VIDEO_LOOKS}


def get_video_look(key: str) -> VideoLook:
    try:
        return LOOK_BY_KEY[key]
    except KeyError as exc:
        raise ValueError(f"Unknown video look {key!r}.") from exc
