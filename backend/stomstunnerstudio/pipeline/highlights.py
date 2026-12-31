"""Highlight detection — transcript in, ranked clips out.

The transcript is cut into overlapping windows so that long videos fit inside
small context windows, each window is scored by the configured provider, and the
resulting candidates are merged, deduplicated, boundary-refined, and ranked.

Overlap matters: a clip straddling a window edge would otherwise be seen only in
halves by both windows and proposed by neither. The overlap costs tokens and
buys back the clips that live on the seams.
"""

from __future__ import annotations

import asyncio
import logging
import re
from bisect import bisect_left, bisect_right
from collections.abc import Callable

from ..db.models import Clip, new_id
from ..providers import (
    ClipCandidate,
    DetectionConfig,
    FallbackProvider,
    LLMProvider,
    ProviderError,
    TranscriptWindow,
    build_fallback_provider,
)
from . import boundaries
from .prepare import Silence
from .transcript import Transcript

log = logging.getLogger(__name__)

ENERGY_PHRASES = (
    "holy shit",
    "oh my god",
    "no way",
    "what just happened",
    "are you kidding",
    "unbelievable",
    "game changer",
    "mind blown",
    "game-changing",
    "mind-blowing",
)
ENERGY_WORDS = {
    "insane",
    "crazy",
    "amazing",
    "brilliant",
    "unreal",
    "wow",
    "explode",
    "exploded",
    "crash",
    "crashed",
    "chase",
    "wreck",
    "mind-blowing",
    "mind blowing",
    "game-changing",
    "game changer",
    "earth-shattering",
    "gamechanger",
}
HOOK_CUES = {
    "why",
    "how",
    "what",
    "wait",
    "watch",
    "imagine",
    "secret",
    "truth",
    "kya",
    "kaise",
    "kyun",
    "socho",
    "dekho",
    "suno",
    "sach",
    "jano",
    "samjho",
    "sachchi baat",
    "right",
    "actually",
    "fact",
    "importantly",
}
STORY_CUES = {
    "but",
    "because",
    "therefore",
    "until",
    "finally",
    "however",
    "lekin",
    "kyunki",
    "isliye",
    "phir",
    "magar",
    "par",
    "although",
    "consequently",
    "Meanwhile",
    "Similarly",
    "Nevertheless",
}
SPECIFIC_INDICATORS = {
    # Numbers and measurements
    "percent",
    "million",
    "billion",
    "rupees",
    "dollars",
    "kg",
    "km",
    "years",
    "year",
    "minutes",
    "seconds",
    "hour",
    "temperature",
    "degree",
    "rank",
    "number",
    "count",
    "total",
    "top",
    "best",
    "worst",
    "record",
    "world",
    "first",
    "last",
    "biggest",
    "smallest",
    "highest",
    "lowest",
}
EMOTIONAL_WORDS = {
    "love",
    "hate",
    "anger",
    "fear",
    "excited",
    "exciting",
    "depressed",
    "sad",
    "joy",
    "happy",
    "proud",
    "shocked",
    "surprised",
    "disgust",
    "awkward",
    "relatable",
    "real",
    "honest",
    "authentic",
    "raw",
}


def _speech_energy_bonus(transcript: Transcript, start_word: int, end_word: int) -> int:
    text = " ".join(
        transcript.words[index].text.lower()
        for index in range(start_word, min(end_word + 1, len(transcript.words)))
    )
    words = set(re.findall(r"[a-z]+", text))
    bonus = sum(2 for word in ENERGY_WORDS if word in words)
    bonus += sum(4 for phrase in ENERGY_PHRASES if phrase in text)
    # numbers/counts increase score; emotional resonance lifts hooks.
    bonus += sum(2 for word in SPECIFIC_INDICATORS if word in words)
    bonus += sum(2 for word in EMOTIONAL_WORDS if word in words)
    return min(bonus, 12)


def _retention_signal_bonus(transcript: Transcript, start_word: int, end_word: int) -> int:
    """Small transcript-derived ranking boost for hook, story and specificity.

    The LLM remains the primary judge. These language-tolerant signals help
    break ties and lift self-contained, concrete moments without claiming to
    predict virality. They are deterministic and use only aligned ASR words.
    """
    selected = transcript.words[max(0, start_word) : min(end_word + 1, len(transcript.words))]
    if not selected:
        return 0
    text = " ".join(word.text.lower() for word in selected)
    tokens = re.findall(r"[\w']+", text, flags=re.UNICODE)
    if not tokens:
        return 0
    words = set(tokens)
    score = 0
    if words & HOOK_CUES:
        score += 3
    if words & STORY_CUES:
        score += 2
    if words & SPECIFIC_INDICATORS:
        score += 2  # numbers, rankings, superlatives increase specificity
    if re.search(r"\d|\b(?:percent|million|billion|rupees|dollars|kg|km|years?)\b", text):
        score += 2
    # Healthy but not repetitive vocabulary tends to make a cleaner short cut.
    diversity = len(words) / len(tokens)
    if 0.42 <= diversity <= 0.86:
        score += 2
    duration = max(0.1, selected[-1].end - selected[0].start)
    words_per_minute = len(selected) * 60 / duration
    if 90 <= words_per_minute <= 230:
        score += 2
    # A complete thought at the end is preferable to an abrupt mid-sentence cut.
    if selected[-1].ends_sentence:
        score += 3
    elif selected[-1].ends_clause:
        score += 1
    # Emotional resonance adds to clip quality
    for word in EMOTIONAL_WORDS:
        if word in words:
            score += 1
            break
    # Payoff indicators: concrete outcomes, advice, conclusions
    payoff_phrases = ["therefore", "so", "thus", "hence", "result", "resulting", "conclusion"]
    if any(p in text for p in payoff_phrases):
        score += 1
    # quotability: short, punchy, memorable phrases
    repeated_word = any(
        tokens[index].casefold() == tokens[index - 1].casefold()
        for index in range(1, len(tokens))
        if tokens[index].isalpha() and 3 <= len(tokens[index]) <= 10
    )
    if not repeated_word and len(tokens) <= 8:
        # Short, unique phrase (not repetitive double-word)
        score += 1
    return min(score, 14)


#: Window length and overlap in seconds of speech.
WINDOW_S = 8 * 60
OVERLAP_S = 60

#: Two candidates covering this much of the same words are the same clip.
DEDUPE_IOU = 0.4

#: Hosted providers tolerate parallel windows; a local model is already
#: saturating the GPU, so extra concurrency only adds contention.
HOSTED_CONCURRENCY = 3
LOCAL_CONCURRENCY = 1


class HighlightError(RuntimeError):
    """Highlight detection produced nothing usable."""


FALLBACK_REASON = (
    "Transcript-based fallback: the highlight model returned no usable clips. "
    "Review this cut before exporting."
)


def _transcript_fallback_candidates(
    transcript: Transcript,
    config: DetectionConfig,
) -> list[ClipCandidate]:
    """Rank sentence-bounded transcript spans without another model request."""
    words = transcript.words
    if not words or config.min_duration_s <= 0 or config.max_duration_s <= config.min_duration_s:
        return []

    sentence_ends = [index for index, word in enumerate(words) if word.ends_sentence]
    if not sentence_ends or sentence_ends[-1] != len(words) - 1:
        sentence_ends.append(len(words) - 1)
    end_times = [words[index].end for index in sentence_ends]
    starts = [0, *(index + 1 for index in sentence_ends[:-1])]
    ideal_duration = (config.min_duration_s + config.max_duration_s) / 2
    duration_span = max(1.0, config.max_duration_s - config.min_duration_s)
    candidates: list[ClipCandidate] = []

    for start_word in starts:
        start_s = words[start_word].start
        first_end = bisect_left(end_times, start_s + config.min_duration_s)
        after_last_end = bisect_right(end_times, start_s + config.max_duration_s)
        if first_end >= after_last_end:
            continue

        ideal_end = bisect_left(end_times, start_s + ideal_duration, first_end, after_last_end)
        end_positions = {
            first_end,
            after_last_end - 1,
            min(ideal_end, after_last_end - 1),
            max(first_end, ideal_end - 1),
        }
        best: ClipCandidate | None = None
        for end_position in end_positions:
            end_word = sentence_ends[end_position]
            duration = words[end_word].end - start_s
            if end_word <= start_word or not (
                config.min_duration_s <= duration <= config.max_duration_s
            ):
                continue

            score = _retention_signal_bonus(transcript, start_word, end_word)
            if config.moment_source in {"combined", "audio"}:
                score += _speech_energy_bonus(transcript, start_word, end_word)
            score += max(0, 10 - round(abs(duration - ideal_duration) * 10 / duration_span))
            score += min(8, round(transcript.pause_before(start_word) * 2))
            score = min(100, 40 + score)
            candidate = ClipCandidate(
                start_word_index=start_word,
                end_word_index=end_word,
                title=transcript.text_between(start_word, min(start_word + 9, end_word)),
                score=score,
                reason=FALLBACK_REASON,
            )
            if best is None or candidate.score > best.score:
                best = candidate
        if best is not None:
            candidates.append(best)

    selected: list[ClipCandidate] = []
    for candidate in sorted(candidates, key=lambda item: item.score, reverse=True):
        if any(
            _iou(
                candidate.start_word_index,
                candidate.end_word_index,
                other.start_word_index,
                other.end_word_index,
            )
            > DEDUPE_IOU
            for other in selected
        ):
            continue
        selected.append(candidate)
        if len(selected) >= max(1, config.max_clips * 3):
            break
    return selected


def build_windows(
    transcript: Transcript,
    *,
    window_s: float = WINDOW_S,
    overlap_s: float = OVERLAP_S,
) -> list[TranscriptWindow]:
    """Split a transcript into overlapping windows.

    Preconditions:
        overlap_s is less than window_s, otherwise windows would never advance.
    """
    if not transcript.words:
        return []
    if overlap_s >= window_s:
        raise ValueError("overlap_s must be smaller than window_s")

    windows: list[TranscriptWindow] = []
    total_words = len(transcript.words)
    cursor = 0

    while cursor < total_words:
        window_start_time = transcript.words[cursor].start
        window_end_time = window_start_time + window_s

        last = cursor
        while last + 1 < total_words and transcript.words[last + 1].end <= window_end_time:
            last += 1

        windows.append(_make_window(transcript, cursor, last))

        if last >= total_words - 1:
            break

        # Step forward by (window - overlap), measured in time then converted
        # back to a word index so overlap stays constant regardless of pace.
        next_time = transcript.words[last].end - overlap_s
        next_cursor = transcript.index_at_time(next_time)
        cursor = max(cursor + 1, next_cursor)

    return windows


def _make_window(transcript: Transcript, first: int, last: int) -> TranscriptWindow:
    start_s, end_s = transcript.time_range(first, last)
    words = transcript.slice(first, last)
    speakers = sorted({w.speaker for w in words if w.speaker})
    return TranscriptWindow(
        text=render_window_text(transcript, first, last),
        first_word=first,
        last_word=last,
        duration_s=end_s - start_s,
        speakers=speakers,
    )


def render_window_text(transcript: Transcript, first: int, last: int) -> str:
    """Render words as ``[index]word`` so the model can cite exact positions.

    Tagging every word is verbose, but it's the reason the model can't
    miscount — it never has to derive an index, only copy one.
    """
    parts: list[str] = []
    current_speaker: str | None = None

    for index in range(first, min(last + 1, len(transcript.words))):
        word = transcript.words[index]
        if word.speaker and word.speaker != current_speaker:
            current_speaker = word.speaker
            parts.append(f"\n<{word.speaker}>")
        parts.append(f"[{index}]{word.text}")

    return " ".join(parts).strip()


# --------------------------------------------------------------------------
# Detection
# --------------------------------------------------------------------------


async def detect(
    transcript: Transcript,
    provider: LLMProvider,
    config: DetectionConfig,
    *,
    job_id: str,
    silences: list[Silence] | None = None,
    on_progress: Callable[[float], None] | None = None,
) -> list[Clip]:
    """Run detection across the whole transcript and return ranked clips."""

    windows = build_windows(transcript)
    if not windows:
        raise HighlightError("The transcript is empty, so there is nothing to clip.")

    log.info("Detecting highlights across %d window(s) with %s.", len(windows), provider.name)

    # --- fallback provider setup ---
    fallback: FallbackProvider | None = None
    if not isinstance(provider, FallbackProvider):
        # Build a fallback chain from the currently configured providers.
        # We include the active provider and any other keyed providers that
        # have API keys configured, so the system can automatically switch
        # when the current provider hits a rate limit or key error.
        from ..config import load as cfg_load
        from ..providers import provider_names

        settings = cfg_load()
        keyed_providers = [
            name
            for name in provider_names()
            if name in settings.providers and getattr(settings.provider(name), "api_key", None)
        ]
        if len(keyed_providers) > 1:
            # Create a fallback chain: active provider first, then others
            chain = [provider.name] + [name for name in keyed_providers if name != provider.name]
            fallback = build_fallback_provider(*chain, max_attempts=3)

    # --- use fallback if available, otherwise use original provider ---
    effective_provider = fallback if fallback is not None else provider
    # -----------------------------------------------------------

    log.info(
        "Detecting highlights across %d window(s) with %s.",
        len(windows),
        effective_provider.name,
    )

    # FreeLLMAPI, OpenRouter and other free routers enforce per-minute quotas
    # shared by every app on the machine; two parallel windows can burn a whole
    # minute's allowance in one shot. Sequential windows plus the cooldown-aware
    # retry below is what actually gets through.
    # Use local concurrency for ollama or any provider without an API key (likely
    # a local model or free-tier router that needs serialized requests).
    needs_local_concurrency = effective_provider.name == "ollama" or not getattr(
        effective_provider, "api_key", None
    )
    concurrency = LOCAL_CONCURRENCY if needs_local_concurrency else HOSTED_CONCURRENCY
    semaphore = asyncio.Semaphore(concurrency)
    completed = 0
    lock = asyncio.Lock()
    failures: list[ProviderError] = []

    async def run_window(window: TranscriptWindow) -> list[ClipCandidate]:
        nonlocal completed
        async with semaphore:
            candidates: list[ClipCandidate] = []
            attempts = 2
            last_error: Exception | None = None
            for attempt in range(attempts):
                try:
                    result = await effective_provider.detect_highlights(window, config)
                    candidates = result.clips
                    last_error = None
                    break
                except Exception as exc:
                    last_error = exc
                    if attempt >= attempts - 1:
                        break
                    text = str(exc)
                    if "429" in text or "rate_limit" in text or "rate-limited" in text:
                        log.warning(
                            "Window %d-%s hit a rate limit; skipping the provider cooldown.",
                            window.first_word,
                            window.last_word,
                        )
                        break
                    delay = 2.0
                    log.warning(
                        "Window %d-%s attempt %d failed (%s); retrying in %.0fs.",
                        window.first_word,
                        window.last_word,
                        attempt + 1,
                        text.splitlines()[0][:120],
                        delay,
                    )
                    await asyncio.sleep(delay)
            if last_error is not None:
                # One bad window shouldn't lose the whole video's other windows.
                log.warning(
                    "Window %d-%d failed (%s); continuing with the remaining windows.",
                    window.first_word,
                    window.last_word,
                    last_error,
                )
                if isinstance(last_error, ProviderError):
                    failures.append(last_error)
                candidates = []
            async with lock:
                completed += 1
                if on_progress:
                    on_progress(completed / len(windows))
            return candidates

    results = await asyncio.gather(*(run_window(w) for w in windows))
    candidates = [c for group in results for c in group]

    clips = (
        build_clips(transcript, candidates, config, job_id=job_id, silences=silences or [])
        if candidates
        else []
    )
    if clips:
        log.info("Produced %d AI-selected clips.", len(clips))
        return clips

    fallback = _transcript_fallback_candidates(transcript, config)
    if fallback:
        if failures:
            log.warning(
                "Highlight provider %s failed for %d/%d windows; using transcript fallback.",
                effective_provider.name,
                len(failures),
                len(windows),
            )
        else:
            log.info("No valid AI clips were returned; using transcript fallback.")
        clips = build_clips(transcript, fallback, config, job_id=job_id, silences=silences or [])
        if clips:
            return clips

    if failures:
        unique_errors = list(dict.fromkeys(str(error) for error in failures))
        details = "\n".join(unique_errors[:2])
        raise HighlightError(
            f"Highlight detection could not get usable results from "
            f"{effective_provider.name} ({len(failures)}/{len(windows)} windows failed), "
            "and the transcript was too short for fallback clips.\n\n"
            f"{details}"
        )
    raise HighlightError(
        "No clips were found. The transcript has no sentence-bounded spans within "
        "the configured clip length."
    )


def build_clips(
    transcript: Transcript,
    candidates: list[ClipCandidate],
    config: DetectionConfig,
    *,
    job_id: str,
    silences: list[Silence] | None = None,
) -> list[Clip]:
    """Deduplicate, refine, rank, and truncate raw candidates into clips."""
    deduped = dedupe(candidates)
    log.info("%d candidates remain after dedupe.", len(deduped))

    clips: list[Clip] = []
    for candidate in deduped:
        boundary = boundaries.refine(
            transcript,
            candidate.start_word_index,
            candidate.end_word_index,
            silences=silences or [],
            min_duration_s=config.min_duration_s,
            max_duration_s=config.max_duration_s,
        )
        if boundary is None:
            log.debug(
                "Dropped candidate %d-%d: no valid boundary within the duration range.",
                candidate.start_word_index,
                candidate.end_word_index,
            )
            continue

        score = candidate.score
        # Retention cues are useful regardless of the primary discovery source;
        # speech energy stays opt-in because chat-only clips may be gameplay-first.
        score = min(
            100,
            score
            + _retention_signal_bonus(
                transcript,
                boundary.start_word,
                boundary.end_word,
            ),
        )
        if config.moment_source in {"combined", "audio"}:
            score = min(
                100,
                score + _speech_energy_bonus(transcript, boundary.start_word, boundary.end_word),
            )

        clips.append(
            Clip(
                id=new_id(),
                job_id=job_id,
                start_s=boundary.start_s,
                end_s=boundary.end_s,
                start_word=boundary.start_word,
                end_word=boundary.end_word,
                title=candidate.title.strip()
                or transcript.text_between(
                    boundary.start_word, min(boundary.start_word + 8, boundary.end_word)
                ),
                hook=candidate.hook.strip(),
                score=score,
                reason=candidate.reason.strip(),
            )
        )

    # Refinement can move edges enough that two survivors now overlap.
    clips = _dedupe_clips(clips)
    clips.sort(key=lambda c: c.score, reverse=True)
    clips = clips[: config.max_clips]

    for rank, clip in enumerate(clips, start=1):
        clip.rank = rank

    log.info("Produced %d final clips.", len(clips))
    return clips


def dedupe(
    candidates: list[ClipCandidate], *, iou_threshold: float = DEDUPE_IOU
) -> list[ClipCandidate]:
    """Greedily keep the highest-scoring candidate from each overlapping cluster.

    Overlapping windows mean the same moment is often proposed two or three
    times, sometimes with slightly different edges. Highest score wins.
    """
    ordered = sorted(candidates, key=lambda c: c.score, reverse=True)
    kept: list[ClipCandidate] = []

    for candidate in ordered:
        if any(
            _iou(
                candidate.start_word_index,
                candidate.end_word_index,
                existing.start_word_index,
                existing.end_word_index,
            )
            > iou_threshold
            for existing in kept
        ):
            continue
        kept.append(candidate)

    return kept


def _dedupe_clips(clips: list[Clip], *, iou_threshold: float = DEDUPE_IOU) -> list[Clip]:
    ordered = sorted(clips, key=lambda c: c.score, reverse=True)
    kept: list[Clip] = []
    for clip in ordered:
        if any(
            _iou(clip.start_word, clip.end_word, other.start_word, other.end_word) > iou_threshold
            for other in kept
        ):
            continue
        kept.append(clip)
    return kept


def _iou(a_start: int, a_end: int, b_start: int, b_end: int) -> float:
    """Intersection over union of two inclusive index ranges."""
    intersection = max(0, min(a_end, b_end) - max(a_start, b_start) + 1)
    if intersection == 0:
        return 0.0
    union = (a_end - a_start + 1) + (b_end - b_start + 1) - intersection
    return intersection / union if union else 0.0
