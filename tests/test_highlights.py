import pytest
from autoclip.pipeline.highlights import _retention_signal_bonus
from autoclip.pipeline.transcript import Transcript, Word
from autoclip.providers import ClipCandidates, DetectionConfig, LLMProvider, ProviderStatus
from autoclip.providers.base import ProviderError


def test_retention_signals_reward_hooks_specificity_and_complete_thoughts() -> None:
    words = [
        Word("Wait", 0.0, 0.3),
        Word("why", 0.3, 0.6),
        Word("does", 0.6, 0.9),
        Word("this", 0.9, 1.2),
        Word("camera", 1.2, 1.7),
        Word("cost", 1.7, 2.0),
        Word("₹50000", 2.0, 2.4),
        Word("but", 2.4, 2.7),
        Word("the", 2.7, 3.0),
        Word("sensor", 3.0, 3.4),
        Word("is", 3.4, 3.6),
        Word("tiny.", 3.6, 4.0),
    ]
    score = _retention_signal_bonus(Transcript(words=words), 0, len(words) - 1)
    assert 8 <= score <= 14


def test_retention_bonus_is_bounded_and_empty_ranges_are_safe() -> None:
    transcript = Transcript(words=[Word("um", 0.0, 1.0)] * 4)
    assert _retention_signal_bonus(transcript, 10, 20) == 0
    assert _retention_signal_bonus(transcript, 0, 3) <= 14


def transcript_with_sentences() -> Transcript:
    words = []
    for sentence in range(40):
        start = sentence * 2.0
        words.extend(
            [
                Word("Why", start, start + 0.2),
                Word("this", start + 0.25, start + 0.5),
                Word("matters.", start + 0.55, start + 0.8),
            ]
        )
    return Transcript(words=words)


class EmptyProvider(LLMProvider):
    name = "ollama"
    requires_key = False

    async def detect_highlights(self, window, config) -> ClipCandidates:
        return ClipCandidates()

    async def _complete(self, system, user, config) -> str:
        raise AssertionError("The direct test provider should not call _complete.")

    async def health_check(self) -> ProviderStatus:
        return ProviderStatus(name=self.name, available=True)


class RateLimitedProvider(EmptyProvider):
    async def detect_highlights(self, window, config) -> ClipCandidates:
        raise ProviderError("429 rate limit", provider=self.name)


@pytest.mark.asyncio
async def test_empty_model_result_uses_fast_transcript_fallback() -> None:
    from autoclip.pipeline.highlights import FALLBACK_REASON, detect

    config = DetectionConfig(min_duration_s=8, max_duration_s=18, max_clips=3)

    clips = await detect(
        transcript_with_sentences(),
        EmptyProvider("test"),
        config,
        job_id="fallback",
    )

    assert clips
    assert len(clips) <= config.max_clips
    assert all(config.min_duration_s <= clip.duration_s <= config.max_duration_s for clip in clips)
    assert all(clip.reason == FALLBACK_REASON for clip in clips)


@pytest.mark.asyncio
async def test_rate_limit_uses_local_fallback_without_cooldown_wait() -> None:
    from autoclip.pipeline.highlights import FALLBACK_REASON, detect

    config = DetectionConfig(min_duration_s=8, max_duration_s=18, max_clips=2)

    clips = await detect(
        transcript_with_sentences(),
        RateLimitedProvider("test"),
        config,
        job_id="fallback",
    )

    assert clips
    assert all(clip.reason == FALLBACK_REASON for clip in clips)
