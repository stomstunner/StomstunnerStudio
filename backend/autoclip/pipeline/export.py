"""Export stage — crop path plus captions plus audio normalisation to an MP4.

The whole render is a single ffmpeg pass. Per-shot crop segments are trimmed out
of the source, cropped independently, scaled to a common output size, and
concatenated in the filtergraph — which is what allows a wide two-shot and a
tight single to sit in one clip without a mid-stream frame-size change.
"""

from __future__ import annotations

import logging
import re
import subprocess
from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np

from ..config import ExportSettings
from ..system import report
from . import captions as captions_module
from . import ffmpeg
from .captions import CaptionStyle
from .reframe.croppath import (
    CropKeyframe,
    CropPath,
    axis_expression,
    decimate,
    segment_crop_filter,
    target_crop_size,
)
from .transcript import Word
from .video_filters import get_video_look

log = logging.getLogger(__name__)

#: Output dimensions per aspect ratio. 1080-wide is the platform sweet spot:
#: high enough to avoid re-encode mush, low enough to upload quickly.
RATIOS: dict[str, tuple[int, int]] = {
    "9:16": (1080, 1920),
    "1:1": (1080, 1080),
    "16:9": (1920, 1080),
}

#: Loudness targets. -14 LUFS integrated with -1.5 dBTP is what every major
#: platform normalises toward, so hitting it ourselves avoids their processing.
LOUDNESS_TRUE_PEAK = -1.5
LOUDNESS_RANGE = 11.0

AUDIO_BITRATE = "192k"
AUDIO_SAMPLE_RATE = 48_000


class ExportError(RuntimeError):
    """Rendering a clip failed."""


@dataclass
class ExportRequest:
    source: Path
    destination: Path
    start_s: float
    end_s: float
    crop_path: CropPath
    words: list[Word]
    style: CaptionStyle
    ratio: str = "9:16"
    burn_captions: bool = True
    frame_mode: str = "crop"
    frame_scale: int = 85
    face_scale: int = 100
    face_x: int = 0
    face_y: int = 0
    game_scale: int = 100
    game_x: int = 0
    game_y: int = 0
    frame_background: str = "#000000"
    video_filter: str = "original"
    channel_name: str = ""
    channel_position: str = "top_center"
    background_music: Path | None = None
    music_volume: int = 20
    source_audio_volume: int = 100
    music_auto_pick: bool = True
    music_start_s: float | None = None
    source_has_audio: bool = True

    @property
    def duration_s(self) -> float:
        return self.end_s - self.start_s


def ratio_dimensions(ratio: str) -> tuple[int, int]:
    if ratio not in RATIOS:
        raise ExportError(f"Unknown ratio {ratio!r}. Available: {', '.join(RATIOS)}")
    return RATIOS[ratio]


def slugify_title(title: str, *, max_length: int = 50) -> str:
    """Filename-safe slug for a clip title."""
    slug = re.sub(r"[^\w\s-]", "", title, flags=re.UNICODE).strip().lower()
    slug = re.sub(r"[\s_-]+", "-", slug).strip("-")
    return slug[:max_length] or "clip"


def output_filename(title: str, ratio: str) -> str:
    return f"{slugify_title(title)}_{ratio.replace(':', 'x')}.mp4"


# --------------------------------------------------------------------------
# Filtergraph construction
# --------------------------------------------------------------------------


def build_video_filtergraph(
    request: ExportRequest,
    *,
    subtitle_name: str | None,
    fonts_name: str = "fonts",
) -> str:
    """Build the ``-filter_complex`` video chain for one clip."""
    out_w, out_h = ratio_dimensions(request.ratio)
    segments = request.crop_path.segments
    if not segments:
        raise ExportError("The crop path has no segments.")

    parts: list[str] = []
    labels: list[str] = []

    podcast_tracks = []
    if request.frame_mode == "podcast_split":
        try:
            from .reframe.faces import sample_faces
            from .reframe.tracker import build_tracks

            observations = sample_faces(
                request.source,
                start_s=request.start_s,
                end_s=request.end_s,
                sample_fps=3.0,
                max_faces=4,
            )
            podcast_tracks = build_tracks(observations)[:2]
        except Exception as exc:  # face tracking is an enhancement; don't block export
            log.warning("Podcast speaker detection unavailable; using two-zone fallback: %s", exc)

    for index, segment in enumerate(segments):
        label = f"v{index}"
        labels.append(f"[{label}]")

        if len(segments) == 1:
            # No trim needed; the input is already seeked to the clip.
            source_label = "[0:v]"
            prefix = ""
        else:
            source_label = f"[s{index}]"
            prefix = (
                f"[0:v]trim=start={segment.start_s:.4f}:end={segment.end_s:.4f},"
                f"setpts=PTS-STARTPTS{source_label}"
            )
            parts.append(prefix)

        if request.frame_mode == "gameplay":
            parts.extend(
                _gameplay_chain(
                    source_label,
                    segment,
                    index,
                    out_w,
                    out_h,
                    face_scale=request.face_scale,
                    face_x=request.face_x,
                    face_y=request.face_y,
                    game_scale=request.game_scale,
                    game_x=request.game_x,
                    game_y=request.game_y,
                )
            )
            continue
        if request.frame_mode == "podcast_split":
            parts.extend(
                _podcast_split_chain(
                    source_label,
                    segment,
                    index,
                    out_w,
                    out_h,
                    request.crop_path.source_width,
                    request.crop_path.source_height,
                    podcast_tracks,
                )
            )
            continue
        frame_mode = "fit" if segment.fit else request.frame_mode
        if frame_mode in {"fit", "blur_background", "solid_background"}:
            parts.extend(
                _fit_chain(
                    source_label,
                    index,
                    out_w,
                    out_h,
                    mode=frame_mode,
                    scale_percent=request.frame_scale,
                    background=request.frame_background,
                )
            )
            continue

        chain = [segment_crop_filter(segment)]
        if segment.zoom > 0:
            chain.append(_zoom_filter(segment.zoom, out_w, out_h))
        chain.append(f"scale={out_w}:{out_h}:flags=lanczos")
        chain.append("setsar=1,format=yuv420p")

        parts.append(f"{source_label}{','.join(chain)}[{label}]")

    if len(segments) == 1:
        current = "[v0]"
    else:
        parts.append(f"{''.join(labels)}concat=n={len(segments)}:v=1:a=0[vcat]")
        current = "[vcat]"

    look = get_video_look(request.video_filter)
    if look.ffmpeg:
        parts.append(f"{current}{look.ffmpeg}[vlook]")
        current = "[vlook]"

    if request.burn_captions and subtitle_name is not None:
        # Bare relative names — ffmpeg runs with its cwd set to the render
        # workspace, so there is nothing here that needs escaping.
        parts.append(f"{current}ass=filename={subtitle_name}:fontsdir={fonts_name}[vout]")
    else:
        parts.append(f"{current}null[vout]")

    if request.background_music is not None:
        parts.extend(_music_audio_chain(request))

    return ";".join(parts)


def _music_audio_chain(request: ExportRequest) -> list[str]:
    duration = request.duration_s
    offset = (
        request.music_start_s
        if request.music_start_s is not None
        else (
            best_music_offset(request.background_music, duration)
            if request.music_auto_pick and request.background_music is not None
            else 0.0
        )
    )
    fade = min(0.65, duration / 4)
    music = (
        f"[1:a]atrim=start={offset:.3f}:duration={duration:.3f},"
        f"asetpts=PTS-STARTPTS,volume={request.music_volume / 100:.3f},"
        "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,"
        f"afade=t=in:st=0:d={fade:.3f},"
        f"afade=t=out:st={max(0.0, duration - fade):.3f}:d={fade:.3f}[music]"
    )
    if not request.source_has_audio:
        return [music, "[music]anull[aout]"]
    original = (
        f"[0:a]volume={request.source_audio_volume / 100:.3f},"
        "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[original]"
    )
    return [
        original,
        music,
        "[original][music]amix=inputs=2:duration=first:dropout_transition=0,"
        "alimiter=limit=0.95[aout]",
    ]


@lru_cache(maxsize=8)
def _music_energy(path: str) -> tuple[float, np.ndarray]:
    """Decode mono music at 1 kHz once; cache it while rendering a batch."""
    info = ffmpeg.probe(Path(path))
    result = subprocess.run(
        [
            ffmpeg.ffmpeg_path(),
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            path,
            "-vn",
            "-ac",
            "1",
            "-ar",
            "1000",
            "-f",
            "s16le",
            "pipe:1",
        ],
        capture_output=True,
        check=True,
    )
    samples = np.frombuffer(result.stdout, dtype="<i2").astype(np.float32) / 32768.0
    return (info.duration_s, samples)


def best_music_offset(path: Path, clip_duration_s: float) -> float:
    """Choose a rhythmic, energetic music passage that fits the clip duration.

    Candidates are scored using loudness, positive energy changes (onsets), and
    upper-quartile energy. This favors a lively passage with movement instead
    of simply taking the first seconds or selecting one isolated loud transient.
    """
    try:
        music_duration, samples = _music_energy(str(path.resolve()))
        latest = max(0.0, music_duration - clip_duration_s)
        if latest <= 0 or samples.size == 0:
            return 0.0
        window = min(samples.size, max(1, round(clip_duration_s * 1000)))
        starts = np.arange(0, max(1, round(latest * 1000)) + 1, 500, dtype=np.int64)
        ends = np.minimum(starts + window, samples.size)
        energy = np.square(samples, dtype=np.float64)
        cumulative = np.concatenate(([0.0], np.cumsum(energy)))
        rms = np.sqrt((cumulative[ends] - cumulative[starts]) / np.maximum(1, ends - starts))

        # A 250 ms envelope makes rhythmic rises measurable without retaining
        # full-resolution audio. Positive changes reward a section with motion.
        hop = 250
        padded = np.pad(samples, (0, (-samples.size) % hop))
        envelope = np.sqrt(np.mean(np.square(padded.reshape(-1, hop), dtype=np.float64), axis=1))
        envelope_energy = np.square(envelope, dtype=np.float64)
        env_cumulative = np.concatenate(([0.0], np.cumsum(envelope_energy)))
        env_starts = starts // hop
        env_ends = np.minimum(np.ceil(ends / hop).astype(np.int64), envelope.size)
        env_counts = np.maximum(1, env_ends - env_starts)
        upper_energy = (env_cumulative[env_ends] - env_cumulative[env_starts]) / env_counts
        upper = np.sqrt(np.maximum(0.0, upper_energy))
        positive_changes = np.maximum(0.0, np.diff(envelope, prepend=envelope[0]))
        onset_cumulative = np.concatenate(([0.0], np.cumsum(positive_changes)))
        onset = (onset_cumulative[env_ends] - onset_cumulative[env_starts]) / env_counts

        def normalized(values: np.ndarray) -> np.ndarray:
            low, high = np.percentile(values, [10, 90])
            if high - low < 1e-8:
                return np.zeros_like(values)
            return np.clip((values - low) / (high - low), 0.0, 1.0)

        scores = 0.55 * normalized(rms) + 0.30 * normalized(onset) + 0.15 * normalized(upper)
        return float(starts[int(np.argmax(scores))] / 1000.0)
    except (OSError, subprocess.CalledProcessError, ValueError, ffmpeg.FFmpegError) as exc:
        log.warning("Could not auto-select a music section from %s: %s", path, exc)
        return 0.0


def music_segment_preview(path: Path, clip_duration_s: float) -> dict[str, float | list[float]]:
    """Return the recommended clip-length segment and a compact track waveform."""
    duration_s, samples = _music_energy(str(path.resolve()))
    start_s = best_music_offset(path, clip_duration_s)
    end_s = min(duration_s, start_s + clip_duration_s)
    bucket_count = 96
    edges = np.linspace(0, samples.size, bucket_count + 1, dtype=np.int64)
    levels = np.array(
        [
            float(np.sqrt(np.mean(np.square(samples[a:b], dtype=np.float64)))) if b > a else 0.0
            for a, b in zip(edges[:-1], edges[1:], strict=True)
        ],
        dtype=np.float64,
    )
    peak = float(np.percentile(levels, 95)) if levels.size else 0.0
    waveform = np.clip(levels / max(peak, 1e-8), 0.06, 1.0)
    return {
        "music_duration_s": duration_s,
        "clip_duration_s": clip_duration_s,
        "start_s": start_s,
        "end_s": end_s,
        "waveform": waveform.tolist(),
    }


def _fit_chain(
    source_label: str,
    index: int,
    out_w: int,
    out_h: int,
    *,
    mode: str,
    scale_percent: int,
    background: str,
) -> list[str]:
    """Contain the source over exact solid black, custom color, or blur fill."""
    scale = max(0.5, min(4.0, scale_percent / 100))
    fg_w = max(2, round(out_w * scale / 2) * 2)
    fg_h = max(2, round(out_h * scale / 2) * 2)
    bg_hex = background.lstrip("#")
    if len(bg_hex) != 6 or any(char not in "0123456789abcdefABCDEF" for char in bg_hex):
        bg_hex = "000000"
    fg_scale = (
        f"scale={fg_w}:{fg_h}:force_original_aspect_ratio=decrease:flags=lanczos[fgscaled{index}]"
    )
    if scale > 1:
        # Keep the visible foreground bounded by the output canvas. A source
        # that is wider than the portrait canvas may still be shorter than
        # out_h at (for example) 110% scale, so a fixed out_w x out_h crop is
        # invalid there. Dynamic min() crops only dimensions that overflow.
        foreground = (
            f"[fgscaled{index}]crop=w='min(iw,{out_w})':h='min(ih,{out_h})':"
            f"x='(iw-ow)/2':y='(ih-oh)/2'[fg{index}]"
        )
    else:
        foreground = f"[fgscaled{index}]null[fg{index}]"
    if mode == "blur_background":
        return [
            f"{source_label}split=2[blurbg{index}][blurfg{index}]",
            f"[blurbg{index}]scale={out_w}:{out_h}:force_original_aspect_ratio=increase:flags=lanczos,"
            f"crop={out_w}:{out_h},boxblur=28:8[bg{index}]",
            f"[blurfg{index}]{fg_scale}",
            foreground,
            f"[bg{index}][fg{index}]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p[v{index}]",
        ]

    color = "000000" if mode == "fit" else bg_hex
    return [
        f"color=c=0x{color}:s={out_w}x{out_h}:r=30[bg{index}]",
        f"{source_label}{fg_scale}",
        foreground,
        f"[bg{index}][fg{index}]overlay=(W-w)/2:(H-h)/2:shortest=1,setsar=1,format=yuv420p[v{index}]",
    ]


def _gameplay_chain(
    source_label: str,
    segment,
    index: int,
    out_w: int,
    out_h: int,
    *,
    face_scale: int,
    face_x: int,
    face_y: int,
    game_scale: int,
    game_x: int,
    game_y: int,
) -> list[str]:
    """Stack a tracked face crop above the complete gameplay frame."""
    top_h = round(out_h * 0.40 / 2) * 2
    bottom_h = out_h - top_h
    crop = segment_crop_filter(segment)
    face_w = max(2, round(out_w * face_scale / 100 / 2) * 2)
    face_h = max(2, round(top_h * face_scale / 100 / 2) * 2)
    game_w = max(2, round(out_w * game_scale / 100 / 2) * 2)
    game_h = max(2, round(bottom_h * game_scale / 100 / 2) * 2)
    face_overlay_x = round(max(0, min(out_w - face_w, (out_w - face_w) / 2 + face_x * out_w / 200)))
    face_overlay_y = round(max(0, min(top_h - face_h, (top_h - face_h) / 2 + face_y * top_h / 200)))
    game_overlay_x = round(max(0, min(out_w - game_w, (out_w - game_w) / 2 + game_x * out_w / 200)))
    game_overlay_y = round(
        max(0, min(bottom_h - game_h, (bottom_h - game_h) / 2 + game_y * bottom_h / 200))
    )
    return [
        f"{source_label}split=2[facein{index}][gamein{index}]",
        f"[facein{index}]{crop},scale={face_w}:{face_h}:force_original_aspect_ratio=increase,"
        f"crop={face_w}:{face_h},setsar=1,format=yuv420p[facecontent{index}]",
        f"color=c=black:s={out_w}x{top_h}:r=30[facebg{index}]",
        f"[facebg{index}][facecontent{index}]"
        f"overlay={face_overlay_x}:{face_overlay_y}:shortest=1,setsar=1[face{index}]",
        f"[gamein{index}]scale={game_w}:{game_h}:force_original_aspect_ratio=decrease:flags=lanczos,"
        f"pad={game_w}:{game_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,format=yuv420p[gamecontent{index}]",
        f"color=c=black:s={out_w}x{bottom_h}:r=30[gamebg{index}]",
        f"[gamebg{index}][gamecontent{index}]"
        f"overlay={game_overlay_x}:{game_overlay_y}:shortest=1,setsar=1[game{index}]",
        f"[face{index}][game{index}]vstack=inputs=2,format=yuv420p[v{index}]",
    ]


def _podcast_split_chain(
    source_label: str,
    segment,
    index: int,
    out_w: int,
    out_h: int,
    source_w: int,
    source_h: int,
    tracks,
) -> list[str]:
    """Render two independently tracked speaker crops in stacked podcast panels.

    Portrait outputs stack the speakers; landscape outputs place them side by
    side. If face detection finds fewer than two people, use two evenly spaced
    source zones so the selected layout still renders predictably.
    """
    vertical = out_h >= out_w
    panel_w = out_w if vertical else out_w // 2
    panel_h = out_h // 2 if vertical else out_h
    crop_w, crop_h = target_crop_size(source_w, source_h, panel_w, panel_h)
    panel_labels = []
    parts = [f"{source_label}split=2[podsrca{index}][podsrcb{index}]"]

    for panel in range(2):
        label = f"pod{index}_{panel}"
        panel_labels.append(f"[{label}]")
        track = tracks[panel] if len(tracks) >= 2 else None
        observations = (
            track.observations_between(segment.start_s, segment.end_s) if track is not None else []
        )
        if observations:
            keyframes = []
            for observation in observations:
                x = min(max(0.0, observation.cx - crop_w / 2), max(0, source_w - crop_w))
                y = min(max(0.0, observation.eye_y - crop_h * 0.32), max(0, source_h - crop_h))
                keyframes.append(CropKeyframe(observation.t, x, y))
            keyframes = decimate(keyframes)
            x_expr = axis_expression(keyframes, "x", offset_s=segment.start_s)
            y_expr = axis_expression(keyframes, "y", offset_s=segment.start_s)
            x_expr, y_expr = x_expr.replace(",", "\\,"), y_expr.replace(",", "\\,")
        else:
            # A stable left/right two-shot fallback when face landmarks aren't
            # available, or only one speaker is visible in the source.
            center_x = source_w * (0.28 if panel == 0 else 0.72)
            x_expr = str(round(min(max(0.0, center_x - crop_w / 2), max(0, source_w - crop_w)), 2))
            y_expr = str(round(max(0, (source_h - crop_h) / 2), 2))
        parts.append(
            f"[podsrc{'a' if panel == 0 else 'b'}{index}]crop={crop_w}:{crop_h}:"
            f"x='{x_expr}':y='{y_expr}',scale={panel_w}:{panel_h}:flags=lanczos,"
            f"setsar=1,format=yuv420p[{label}]"
        )

    layout = "vstack" if vertical else "hstack"
    parts.append(f"{''.join(panel_labels)}{layout}=inputs=2:shortest=1,format=yuv420p[v{index}]")
    return parts


def _zoom_filter(zoom: float, out_w: int, out_h: int) -> str:
    """A slow push-in over the segment.

    Uses ``zoompan``, which is the only filter that can change apparent scale
    while holding a fixed output size. Off by default — at very small
    increments it can step visibly, and a locked frame beats a stuttering one.
    """
    end_zoom = 1.0 + zoom
    return f"zoompan=z='min(zoom+{zoom / 240:.6f},{end_zoom:.4f})':d=1:s={out_w}x{out_h}:fps=30"


def build_audio_filtergraph(settings: ExportSettings) -> str:
    return f"loudnorm=I={settings.loudness_lufs}:TP={LOUDNESS_TRUE_PEAK}:LRA={LOUDNESS_RANGE}"


def encoder_args(settings: ExportSettings) -> list[str]:
    """Pick the video encoder and its quality settings.

    NVENC is materially faster where available. Its quality knob is ``-cq``
    rather than ``-crf``, and the two scales are close enough that reusing the
    configured value keeps output consistent between machines.
    """
    if settings.prefer_hardware_encoder and report().ffmpeg.nvenc_works:
        return [
            "-c:v",
            "h264_nvenc",
            "-preset",
            "p5",
            "-rc",
            "vbr",
            "-cq",
            str(settings.crf),
            "-b:v",
            "0",
            "-profile:v",
            "high",
        ]
    return [
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        str(settings.crf),
        "-profile:v",
        "high",
    ]


# --------------------------------------------------------------------------
# Rendering
# --------------------------------------------------------------------------


def export_clip(
    request: ExportRequest,
    *,
    work_dir: Path,
    settings: ExportSettings | None = None,
    on_progress: Callable[[float], None] | None = None,
    cancelled: Callable[[], bool] | None = None,
) -> Path:
    """Render one clip to an MP4 and return the output path.

    Preconditions:
        request.source exists; request.crop_path segments span the clip duration
        in clip-relative seconds.
    """
    settings = settings or ExportSettings()
    out_w, out_h = ratio_dimensions(request.ratio)

    # Each clip renders in its own workspace so concurrent exports can't collide
    # on the shared `captions.ass` name that the relative-path scheme requires.
    workspace = work_dir / request.destination.stem
    workspace.mkdir(parents=True, exist_ok=True)

    subtitle_name: str | None = None
    fonts_name = "fonts"
    render_cwd: Path | None = None

    if request.burn_captions and (request.words or request.channel_name.strip()):
        ass_path = captions_module.write_ass(
            workspace / "captions.ass",
            request.words,
            request.style,
            width=out_w,
            height=out_h,
            time_offset_s=request.start_s,
            brand_name=request.channel_name,
            brand_position=request.channel_position,
            duration_s=request.duration_s,
        )
        render_cwd, subtitle_name, fonts_name = ffmpeg.relative_filter_workspace(
            ass_path, captions_module.FONT_DIR
        )

    filtergraph = build_video_filtergraph(
        request, subtitle_name=subtitle_name, fonts_name=fonts_name
    )
    if request.background_music is not None:
        # FFmpeg does not allow -af on audio already produced by a complex
        # filtergraph. Normalize after mixing, inside that same graph instead.
        filtergraph += f";[aout]{build_audio_filtergraph(settings)}[anorm]"

    request.destination.parent.mkdir(parents=True, exist_ok=True)

    # Input and output paths are ordinary argv arguments, so they stay absolute
    # and need no escaping regardless of the working directory.
    args = [
        # Seeking before -i decodes from the nearest keyframe and is far faster
        # than an output-side seek; modern ffmpeg keeps it frame-accurate.
        "-ss",
        f"{request.start_s:.4f}",
        "-t",
        f"{request.duration_s:.4f}",
        "-i",
        str(request.source),
        *(
            ["-stream_loop", "-1", "-i", str(request.background_music)]
            if request.background_music is not None
            else []
        ),
        "-filter_complex",
        filtergraph,
        "-map",
        "[vout]",
        "-map",
        "[anorm]" if request.background_music is not None else "0:a?",
        *(
            []
            if request.background_music is not None
            else ["-af", build_audio_filtergraph(settings)]
        ),
        *encoder_args(settings),
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        AUDIO_BITRATE,
        "-ar",
        str(AUDIO_SAMPLE_RATE),
        "-movflags",
        "+faststart",
        str(request.destination),
    ]

    try:
        ffmpeg.run(
            args,
            total_duration_s=request.duration_s,
            on_progress=on_progress,
            cancelled=cancelled,
            cwd=render_cwd,
        )
    except ffmpeg.FFmpegError as exc:
        raise ExportError(f"Could not render {request.destination.name}.\n{exc}") from exc

    if not request.destination.exists() or request.destination.stat().st_size == 0:
        raise ExportError(f"ffmpeg reported success but {request.destination.name} is empty.")

    if settings.write_srt and request.words:
        captions_module.write_srt(
            request.destination.with_suffix(".srt"),
            request.words,
            time_offset_s=request.start_s,
        )

    log.info(
        "Exported %s (%.1fs, %s)",
        request.destination.name,
        request.duration_s,
        request.ratio,
    )
    return request.destination
