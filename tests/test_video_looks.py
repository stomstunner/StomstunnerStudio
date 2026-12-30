"""Fast checks for video scale limits and the curated export looks."""

from pathlib import Path

import pytest
from autoclip.api.schemas import CaptionPatchIn, ExportRequestIn
from autoclip.pipeline import captions, export
from autoclip.pipeline.reframe.croppath import centre_crop
from autoclip.pipeline.video_filters import VIDEO_LOOKS
from pydantic import ValidationError


def _request(**overrides) -> export.ExportRequest:
    return export.ExportRequest(
        source=Path("source.mp4"),
        destination=Path("out.mp4"),
        start_s=0,
        end_s=10,
        crop_path=centre_crop(1920, 1080, 10),
        words=[],
        style=captions.get_style("bold_pop"),
        **overrides,
    )


def test_scale_up_to_400_percent_is_applied_in_background_modes() -> None:
    request = _request(frame_mode="solid_background", frame_scale=400)
    graph = export.build_video_filtergraph(request, subtitle_name=None)
    assert "scale=4320:7680:force_original_aspect_ratio=decrease" in graph
    # Oversized foreground is centre-trimmed to the canvas; the dynamic min()
    # form keeps the crop valid when a wide source is shorter than the canvas.
    assert "crop=w='min(iw,1080)':h='min(ih,1920)'" in graph
    assert "overlay=(W-w)/2:(H-h)/2" in graph


@pytest.mark.parametrize("look", VIDEO_LOOKS[1:], ids=lambda look: look.key)
def test_every_video_look_is_added_to_export_graph(look) -> None:
    graph = export.build_video_filtergraph(_request(video_filter=look.key), subtitle_name=None)
    assert look.ffmpeg in graph
    assert "[vlook]" in graph


def test_original_video_look_does_not_add_color_filter() -> None:
    graph = export.build_video_filtergraph(_request(video_filter="original"), subtitle_name=None)
    assert "[vlook]" not in graph


def test_scale_api_accepts_400_and_rejects_out_of_range() -> None:
    assert CaptionPatchIn(frame_scale=400).frame_scale == 400
    assert ExportRequestIn(frame_scale=400).frame_scale == 400
    with pytest.raises(ValidationError):
        CaptionPatchIn(frame_scale=401)
