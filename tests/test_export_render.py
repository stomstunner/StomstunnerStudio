"""End-to-end render tests against real ffmpeg.

These are the tests that catch what unit tests structurally cannot: a
filtergraph that parses but produces the wrong thing, a font libass can't
resolve, a path escaping bug that only appears on Windows, an encoder flag the
local build rejects. Marked ``slow`` — they shell out and encode video.
"""

from __future__ import annotations

import subprocess
import wave
from pathlib import Path

import numpy as np
import pytest
from autoclip.config import ExportSettings
from autoclip.pipeline import captions, export, ffmpeg
from autoclip.pipeline.reframe.croppath import (
    CropKeyframe,
    CropPath,
    CropSegment,
    Strategy,
    centre_crop,
)
from autoclip.pipeline.transcript import Word

pytestmark = pytest.mark.slow

SOURCE_W, SOURCE_H = 1280, 720
SOURCE_DURATION = 10.0


@pytest.fixture(scope="module")
def source_video(tmp_path_factory) -> Path:
    """A synthetic 1280x720 test clip with a tone, generated once per session."""
    path = tmp_path_factory.mktemp("media") / "source.mp4"
    subprocess.run(
        [
            ffmpeg.ffmpeg_path(),
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"testsrc2=size={SOURCE_W}x{SOURCE_H}:rate=30:duration={SOURCE_DURATION}",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency=440:duration={SOURCE_DURATION}",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-shortest",
            str(path),
        ],
        check=True,
        capture_output=True,
    )
    return path


@pytest.fixture
def words() -> list[Word]:
    """Words spanning 2.0-7.0s of the source, matching the clip under test."""
    texts = [
        "this",
        "is",
        "a",
        "test",
        "of",
        "the",
        "caption",
        "rendering",
        "pipeline",
        "right",
        "now",
    ]
    step = 5.0 / len(texts)
    return [
        Word(text=text, start=2.0 + i * step, end=2.0 + i * step + step * 0.85)
        for i, text in enumerate(texts)
    ]


def make_request(source: Path, destination: Path, crop_path: CropPath, words, **kwargs):
    return export.ExportRequest(
        source=source,
        destination=destination,
        start_s=2.0,
        end_s=7.0,
        crop_path=crop_path,
        words=words,
        style=kwargs.pop("style", captions.get_style("bold_pop")),
        **kwargs,
    )


def _assert_non_silent_audio(path: Path) -> None:
    decoded = subprocess.run(
        [
            ffmpeg.ffmpeg_path(),
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(path),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "8000",
            "-f",
            "s16le",
            "pipe:1",
        ],
        check=True,
        capture_output=True,
    )
    samples = np.frombuffer(decoded.stdout, dtype="<i2")
    assert samples.size > 0
    assert int(np.max(np.abs(samples))) > 500


class TestSingleSegmentRender:
    def test_renders_a_vertical_clip(self, source_video, words, tmp_path) -> None:
        destination = tmp_path / "out.mp4"
        request = make_request(
            source_video, destination, centre_crop(SOURCE_W, SOURCE_H, 5.0), words
        )

        export.export_clip(request, work_dir=tmp_path / "work")

        assert destination.exists()
        info = ffmpeg.probe(destination)
        assert (info.width, info.height) == (1080, 1920)
        assert info.has_audio
        assert info.duration_s == pytest.approx(5.0, abs=0.35)
        _assert_non_silent_audio(destination)

    @pytest.mark.parametrize("source_has_audio", [True, False])
    def test_background_music_renders_audio_for_both_source_types(
        self, source_video, tmp_path, source_has_audio: bool
    ) -> None:
        source = source_video
        if not source_has_audio:
            source = tmp_path / "silent.mp4"
            subprocess.run(
                [
                    ffmpeg.ffmpeg_path(),
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-y",
                    "-i",
                    str(source_video),
                    "-an",
                    "-c:v",
                    "libx264",
                    "-t",
                    "10",
                    str(source),
                ],
                check=True,
                capture_output=True,
            )
        destination = tmp_path / f"music_{source_has_audio}.mp4"
        request = make_request(
            source,
            destination,
            centre_crop(SOURCE_W, SOURCE_H, 5.0),
            [],
            background_music=source_video,
            music_volume=25,
            source_audio_volume=60,
            music_auto_pick=False,
            music_start_s=1.0,
            source_has_audio=source_has_audio,
        )
        export.export_clip(request, work_dir=tmp_path / "work")
        output = ffmpeg.probe(destination)
        assert output.has_audio
        assert output.duration_s == pytest.approx(5.0, abs=0.5)
        _assert_non_silent_audio(destination)

    @pytest.mark.parametrize("ratio", ["9:16", "1:1", "16:9"])
    def test_every_ratio_renders(self, source_video, words, tmp_path, ratio: str) -> None:
        destination = tmp_path / f"out_{ratio.replace(':', 'x')}.mp4"
        aspect = tuple(int(part) for part in ratio.split(":"))
        crop_path = centre_crop(SOURCE_W, SOURCE_H, 5.0, aspect_w=aspect[0], aspect_h=aspect[1])

        export.export_clip(
            make_request(source_video, destination, crop_path, words, ratio=ratio),
            work_dir=tmp_path / "work",
        )

        info = ffmpeg.probe(destination)
        assert (info.width, info.height) == export.ratio_dimensions(ratio)

    @pytest.mark.parametrize("style_key", list(captions.PRESETS))
    def test_every_caption_style_burns_in(
        self, source_video, words, tmp_path, style_key: str
    ) -> None:
        # A style whose font libass can't resolve still "succeeds" but renders
        # in a substituted face, so this checks the render completes for each.
        destination = tmp_path / f"out_{style_key}.mp4"
        request = make_request(
            source_video,
            destination,
            centre_crop(SOURCE_W, SOURCE_H, 5.0),
            words,
            style=captions.get_style(style_key),
        )

        export.export_clip(request, work_dir=tmp_path / "work")

        assert destination.stat().st_size > 1000

    def test_captions_visibly_change_the_output(self, source_video, words, tmp_path) -> None:
        """Burned captions must actually alter the pixels.

        Without this, a silently-failing `ass` filter would leave every other
        assertion passing while shipping clips with no captions on them.
        """
        with_captions = tmp_path / "with.mp4"
        without_captions = tmp_path / "without.mp4"

        export.export_clip(
            make_request(source_video, with_captions, centre_crop(SOURCE_W, SOURCE_H, 5.0), words),
            work_dir=tmp_path / "work",
        )
        export.export_clip(
            make_request(
                source_video,
                without_captions,
                centre_crop(SOURCE_W, SOURCE_H, 5.0),
                words,
                burn_captions=False,
            ),
            work_dir=tmp_path / "work",
        )

        assert _frame_signature(with_captions, 2.5) != _frame_signature(without_captions, 2.5)


class TestMultiSegmentRender:
    def test_concatenated_segments_render(self, source_video, words, tmp_path) -> None:
        crop_w, crop_h = 404, 720
        crop_path = CropPath(
            source_width=SOURCE_W,
            source_height=SOURCE_H,
            segments=[
                CropSegment(
                    start_s=0.0,
                    end_s=2.5,
                    width=crop_w,
                    height=crop_h,
                    keyframes=[CropKeyframe(0.0, 100.0, 0.0)],
                    strategy=Strategy.TRACK,
                ),
                CropSegment(
                    start_s=2.5,
                    end_s=5.0,
                    width=crop_w,
                    height=crop_h,
                    keyframes=[CropKeyframe(2.5, 700.0, 0.0)],
                    strategy=Strategy.TRACK,
                ),
            ],
        )
        destination = tmp_path / "multi.mp4"

        export.export_clip(
            make_request(source_video, destination, crop_path, words),
            work_dir=tmp_path / "work",
        )

        info = ffmpeg.probe(destination)
        assert (info.width, info.height) == (1080, 1920)
        assert info.duration_s == pytest.approx(5.0, abs=0.35)

    def test_segments_actually_show_different_regions(self, source_video, words, tmp_path) -> None:
        """A crop that doesn't move would make the two segments identical."""
        crop_w, crop_h = 404, 720
        crop_path = CropPath(
            source_width=SOURCE_W,
            source_height=SOURCE_H,
            segments=[
                CropSegment(
                    start_s=0.0,
                    end_s=2.5,
                    width=crop_w,
                    height=crop_h,
                    keyframes=[CropKeyframe(0.0, 0.0, 0.0)],
                ),
                CropSegment(
                    start_s=2.5,
                    end_s=5.0,
                    width=crop_w,
                    height=crop_h,
                    keyframes=[CropKeyframe(2.5, 876.0, 0.0)],
                ),
            ],
        )
        destination = tmp_path / "regions.mp4"

        export.export_clip(
            make_request(source_video, destination, crop_path, words, burn_captions=False),
            work_dir=tmp_path / "work",
        )

        assert _frame_signature(destination, 1.0) != _frame_signature(destination, 4.0)

    def test_animated_crop_expression_renders(self, source_video, words, tmp_path) -> None:
        crop_path = CropPath(
            source_width=SOURCE_W,
            source_height=SOURCE_H,
            segments=[
                CropSegment(
                    start_s=0.0,
                    end_s=5.0,
                    width=404,
                    height=720,
                    keyframes=[
                        CropKeyframe(0.0, 0.0, 0.0),
                        CropKeyframe(2.5, 400.0, 0.0),
                        CropKeyframe(5.0, 876.0, 0.0),
                    ],
                    strategy=Strategy.TRACK,
                )
            ],
        )
        destination = tmp_path / "animated.mp4"

        export.export_clip(
            make_request(source_video, destination, crop_path, words, burn_captions=False),
            work_dir=tmp_path / "work",
        )

        # A broken expression would evaluate to a constant, leaving these equal.
        assert _frame_signature(destination, 0.5) != _frame_signature(destination, 4.5)

    def test_fit_segment_renders_with_blurred_background(
        self, source_video, words, tmp_path
    ) -> None:
        crop_path = CropPath(
            source_width=SOURCE_W,
            source_height=SOURCE_H,
            segments=[
                CropSegment(
                    start_s=0.0,
                    end_s=5.0,
                    width=SOURCE_W,
                    height=SOURCE_H,
                    keyframes=[CropKeyframe(0.0, 0.0, 0.0)],
                    strategy=Strategy.WIDE,
                    fit=True,
                )
            ],
        )
        destination = tmp_path / "fit.mp4"

        export.export_clip(
            make_request(source_video, destination, crop_path, words),
            work_dir=tmp_path / "work",
        )

        info = ffmpeg.probe(destination)
        assert (info.width, info.height) == (1080, 1920)


class TestEncoding:
    def test_software_encoder_path(self, source_video, words, tmp_path) -> None:
        settings = ExportSettings(prefer_hardware_encoder=False)
        destination = tmp_path / "x264.mp4"

        export.export_clip(
            make_request(source_video, destination, centre_crop(SOURCE_W, SOURCE_H, 5.0), words),
            work_dir=tmp_path / "work",
            settings=settings,
        )

        assert ffmpeg.probe(destination).video_codec == "h264"

    def test_output_is_yuv420p(self, source_video, words, tmp_path) -> None:
        # Anything else fails to play on a surprising number of phones.
        destination = tmp_path / "pixfmt.mp4"
        export.export_clip(
            make_request(source_video, destination, centre_crop(SOURCE_W, SOURCE_H, 5.0), words),
            work_dir=tmp_path / "work",
        )

        result = subprocess.run(
            [
                ffmpeg.ffprobe_path(),
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=pix_fmt",
                "-of",
                "csv=p=0",
                str(destination),
            ],
            capture_output=True,
            text=True,
            check=True,
        )

        assert result.stdout.strip() == "yuv420p"

    def test_srt_sidecar_is_written_when_requested(self, source_video, words, tmp_path) -> None:
        settings = ExportSettings(write_srt=True)
        destination = tmp_path / "sidecar.mp4"

        export.export_clip(
            make_request(source_video, destination, centre_crop(SOURCE_W, SOURCE_H, 5.0), words),
            work_dir=tmp_path / "work",
            settings=settings,
        )

        assert destination.with_suffix(".srt").exists()

    def test_progress_reaches_completion(self, source_video, words, tmp_path) -> None:
        seen: list[float] = []

        export.export_clip(
            make_request(
                source_video, tmp_path / "progress.mp4", centre_crop(SOURCE_W, SOURCE_H, 5.0), words
            ),
            work_dir=tmp_path / "work",
            on_progress=seen.append,
        )

        assert seen
        assert seen[-1] == 1.0
        assert all(0.0 <= value <= 1.0 for value in seen)


class TestPathsWithSpecialCharacters:
    def test_directory_with_spaces_and_punctuation(self, source_video, words, tmp_path) -> None:
        """The escaping test that actually matters on Windows.

        A drive letter plus a space plus an apostrophe is the combination that
        breaks naive filtergraph quoting.
        """
        awkward = tmp_path / "My Clips (2026)" / "it's here"
        awkward.mkdir(parents=True)
        destination = awkward / "out.mp4"

        export.export_clip(
            make_request(source_video, destination, centre_crop(SOURCE_W, SOURCE_H, 5.0), words),
            work_dir=awkward / "work",
        )

        assert destination.exists()
        assert ffmpeg.probe(destination).width == 1080


def _frame_signature(video: Path, timestamp: float) -> str:
    """Hash one frame's pixels, for comparing rendered output."""
    result = subprocess.run(
        [
            ffmpeg.ffmpeg_path(),
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            str(timestamp),
            "-i",
            str(video),
            "-frames:v",
            "1",
            "-f",
            "hash",
            "-hash",
            "md5",
            "-",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return result.stdout.strip()


def test_fit_mode_preserves_full_source_with_black_bars() -> None:
    request = make_request(
        Path("source.mp4"),
        Path("out.mp4"),
        centre_crop(SOURCE_W, SOURCE_H, 5.0),
        [],
        frame_mode="fit",
    )
    graph = export.build_video_filtergraph(request, subtitle_name=None)
    assert "force_original_aspect_ratio=decrease" in graph
    assert "color=c=0x000000:s=1080x1920" in graph
    assert "scale=918:1632:force_original_aspect_ratio=decrease" in graph
    assert "overlay=(W-w)/2:(H-h)/2" in graph


@pytest.mark.parametrize(
    ("mode", "expected"),
    [
        ("blur_background", "boxblur=28:8"),
        ("solid_background", "color=c=0x000000:s=1080x1920"),
    ],
)
def test_background_modes_fill_frame_without_distorting_video(mode: str, expected: str) -> None:
    request = make_request(
        Path("source.mp4"),
        Path("out.mp4"),
        centre_crop(SOURCE_W, SOURCE_H, 5.0),
        [],
        frame_mode=mode,
        frame_scale=72,
        frame_background="#000000",
    )
    graph = export.build_video_filtergraph(request, subtitle_name=None)
    assert expected in graph
    assert "scale=778:1382:force_original_aspect_ratio=decrease" in graph


def test_zoomed_background_crop_is_bounded_for_wide_source_in_portrait() -> None:
    request = make_request(
        Path("source.mp4"),
        Path("out.mp4"),
        centre_crop(SOURCE_W, SOURCE_H, 5.0),
        [],
        frame_mode="blur_background",
        frame_scale=110,
    )
    graph = export.build_video_filtergraph(request, subtitle_name=None)
    # At 110%, a wide video may be less than 1920px tall. Crop only the
    # dimensions that overflow instead of demanding a full portrait crop.
    assert "crop=w='min(iw,1080)':h='min(ih,1920)'" in graph


def test_gameplay_mode_stacks_tracked_closeup_over_full_frame() -> None:
    request = make_request(
        Path("source.mp4"),
        Path("out.mp4"),
        centre_crop(SOURCE_W, SOURCE_H, 5.0),
        [],
        frame_mode="gameplay",
    )
    graph = export.build_video_filtergraph(request, subtitle_name=None)
    assert "split=2[facein0][gamein0]" in graph
    assert "vstack=inputs=2" in graph
    assert "pad=1080:1152:(ow-iw)/2:(oh-ih)/2:black" in graph


def test_podcast_split_mode_builds_two_speaker_panels(monkeypatch) -> None:
    from autoclip.pipeline.reframe import faces

    monkeypatch.setattr(faces, "sample_faces", lambda *_args, **_kwargs: [])
    request = make_request(
        Path("source.mp4"),
        Path("out.mp4"),
        centre_crop(SOURCE_W, SOURCE_H, 5.0),
        [],
        frame_mode="podcast_split",
    )
    graph = export.build_video_filtergraph(request, subtitle_name=None)
    assert "crop=810:720" in graph
    assert "vstack=inputs=2" in graph
    assert "[pod0_0][pod0_1]" in graph


def test_podcast_split_tracks_both_speakers_over_time(monkeypatch) -> None:
    from autoclip.pipeline.reframe import faces

    def two_speakers(*_args, **_kwargs):
        return [
            faces.FaceObservation(t, cx, 250, 100, 130, 220, 0.1)
            for t, cx in [(0.0, 280), (0.5, 320), (1.0, 380)]
        ] + [
            faces.FaceObservation(t, cx, 260, 110, 140, 225, 0.2)
            for t, cx in [(0.0, 980), (0.5, 940), (1.0, 900)]
        ]

    monkeypatch.setattr(faces, "sample_faces", two_speakers)
    request = make_request(
        Path("source.mp4"),
        Path("out.mp4"),
        centre_crop(SOURCE_W, SOURCE_H, 5.0),
        [],
        frame_mode="podcast_split",
    )
    graph = export.build_video_filtergraph(request, subtitle_name=None)
    assert graph.count("if(lt(t\\,") >= 2
    assert "crop=810:720:x='" in graph


def test_podcast_split_mode_renders_when_face_detection_has_no_tracks(
    source_video, tmp_path, monkeypatch
) -> None:
    from autoclip.pipeline.reframe import faces

    monkeypatch.setattr(faces, "sample_faces", lambda *_args, **_kwargs: [])
    destination = tmp_path / "podcast-split.mp4"
    request = make_request(
        source_video,
        destination,
        centre_crop(SOURCE_W, SOURCE_H, 5.0),
        [],
        frame_mode="podcast_split",
        burn_captions=False,
    )
    export.export_clip(request, work_dir=tmp_path / "podcast-work")
    info = ffmpeg.probe(destination)
    assert (info.width, info.height) == (1080, 1920)
    assert info.has_audio


def test_manual_background_music_window_and_mix_levels_are_applied() -> None:
    request = make_request(
        Path("source.mp4"),
        Path("out.mp4"),
        centre_crop(SOURCE_W, SOURCE_H, 5.0),
        [],
        background_music=Path("track.m4a"),
        music_volume=32,
        source_audio_volume=75,
        music_auto_pick=False,
        music_start_s=18.5,
    )
    graph = export.build_video_filtergraph(request, subtitle_name=None)
    assert "atrim=start=18.500:duration=5.000" in graph
    assert "volume=0.320" in graph
    assert "volume=0.750" in graph
    assert "amix=inputs=2" in graph


def test_auto_music_pick_selects_the_strongest_fitting_section(tmp_path) -> None:
    sample_rate = 8000
    time_axis = np.arange(sample_rate * 8) / sample_rate
    amplitudes = np.where(time_axis < 4.0, 0.04, 0.6)
    samples = (np.sin(2 * np.pi * 440 * time_axis) * amplitudes * 32767).astype("<i2")
    track = tmp_path / "two-levels.wav"
    with wave.open(str(track), "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(sample_rate)
        output.writeframes(samples.tobytes())

    offset = export.best_music_offset(track, 2.0)

    assert 4.0 <= offset <= 6.0
