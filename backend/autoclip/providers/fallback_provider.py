"""Fallback provider that tries multiple providers in sequence.

When the current provider fails (rate limit, key error, connection issue),
automatically switches to the next configured provider. This ensures clip
generation continues even when one provider exhausts its rate limit or becomes
unavailable.
"""

from __future__ import annotations

import logging

from ..config import Settings
from ..providers.base import (
    ClipCandidates,
    DetectionConfig,
    LLMProvider,
    ProviderError,
    ProviderStatus,
    TranscriptWindow,
)  # noqa: F401  — resolved lazily via _build inside functions

log = logging.getLogger(__name__)


class FallbackProvider(LLMProvider):
    """Tries multiple LLM providers in sequence, falling back on failure.

    The constructor accepts either provider names (strings) or already-constructed
    ``LLMProvider`` instances.  When ``_complete`` (inherited from ``LLMProvider``)
    is called it delegates to the current provider; if that raises a
    ``ProviderError`` (or any subclass) the next provider in the chain is tried,
    up to ``max_attempts`` times.

    Example
    -------
    >>> from providers import FallbackProvider, build_provider
    >>> from config import Settings
    >>> settings = Settings()
    >>> provider = FallbackProvider(
    ...     "openai", "anthropic", "gemini", max_attempts=2
    ... )  # tries openai, then anthropic, then gives up
    """

    def __init__(
        self,
        *providers,
        max_attempts: int = 3,
    ):
        # Accept provider names (strings) or LLMProvider instances.
        self._providers: list[LLMProvider] = []
        for p in providers:
            if isinstance(p, str):
                # Imported here: providers/__init__ imports this module, so a
                # top-level import would be circular.
                from . import build_provider as _build

                self._providers.append(_build(p))
            else:
                self._providers.append(p)
        self.max_attempts = max_attempts
        self._tried: list[str] = []

    @property
    def name(self) -> str:
        return "fallback-" + "-".join(p.name for p in self._providers)

    def _provider_index(self) -> int:
        return len(self._tried) if self._tried else 0

    async def _complete(self, system: str, user: str, config: DetectionConfig) -> str:
        last_error: Exception | None = None
        attempts = 0

        while attempts < self.max_attempts:
            idx = self._provider_index()
            if idx >= len(self._providers):
                break
            provider = self._providers[idx]
            try:
                result = await provider._complete(system, user, config)
                # Reset tried list on success so we cycle back to the start next time.
                self._tried = []
                return result
            except ProviderError as exc:
                last_error = exc
                self._tried.append(provider.name)
                log.warning(
                    "Fallback provider %s failed (%s); trying next.",
                    provider.name,
                    exc,
                )
                attempts += 1
            except Exception as exc:
                last_error = ProviderError(
                    f"Unexpected error from {provider.name}: {exc}",
                    provider=provider.name,
                )
                self._tried.append(provider.name)
                log.warning(
                    "Fallback provider %s threw unexpected error (%s); trying next.",
                    provider.name,
                    exc,
                )
                attempts += 1

        # All providers exhausted
        self._tried = []
        raise last_error or ProviderError(
            "All fallback providers exhausted.",
            provider=self.name,
        )

    async def health_check(self) -> ProviderStatus:
        # Check the first provider; if it's unavailable, try the next.
        for provider in self._providers:
            status = await provider.health_check()
            if status.available:
                return status
        # All unavailable – return the last status with a composite detail.
        detail_parts: list[str] = []
        for provider in self._providers:
            s = await provider.health_check()
            detail_parts.append(f"{provider.name}: {s.detail or 'unavailable'}")
        return ProviderStatus(
            name=self.name,
            available=False,
            detail="; ".join(detail_parts),
        )

    def detect_highlights(  # type: ignore[override]
        self, window: TranscriptWindow, config: DetectionConfig
    ) -> ClipCandidates:
        """Not implemented for the fallback provider — use _complete instead."""
        raise NotImplementedError("Use the async _complete method for fallback detection.")

    def __str__(self) -> str:
        return self.name


def build_fallback_provider(
    *provider_names: str, max_attempts: int = 3, settings: Settings | None = None
) -> FallbackProvider:
    """Convenience function to build a :class:`FallbackProvider` from names.

    Example
    -------
    >>> from providers import build_fallback_provider
    >>> provider = build_fallback_provider("openai", "anthropic", max_attempts=2)
    """
    settings = settings or Settings()
    providers: list[LLMProvider] = []
    for name in provider_names:
        try:
            from . import build_provider as _build

            p = _build(name, settings)
            providers.append(p)
        except Exception as exc:
            log.warning("Could not build provider %s: %s", name, exc)
    if not providers:
        raise ValueError("No valid providers specified for fallback chain.")
    return FallbackProvider(*providers, max_attempts=max_attempts)
