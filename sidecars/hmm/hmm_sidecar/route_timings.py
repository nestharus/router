from __future__ import annotations

import time
from dataclasses import dataclass

from .embedding_stats import EmbedStats


@dataclass(frozen=True, slots=True)
class RouteTimings:
    """Wall-clock cost of each stage of one routing decision, in milliseconds.

    The decision runs to completion before the router dispatches the upstream
    request, so this is time added to the caller's wait for a first token. It is
    reported per stage because the stages have very different characters: the
    embed hop is a network round trip whose cost tracks how many turns missed
    the cache, while the rest is local numpy/XGBoost work that tracks sequence
    length. Without the split, a regression in either is a single opaque number.

    Carries no text, ids, or model output — only durations and counts — so it is
    safe to log verbatim.
    """

    sequence_ms: float
    embed_ms: float
    hmm_ms: float
    classifier_ms: float
    total_ms: float
    turns: int
    embed_requested: int
    embed_cached: int
    embed_fetched: int

    @classmethod
    def build(
        cls,
        *,
        started: float,
        sequence_ms: float,
        embed_ms: float,
        hmm_ms: float,
        classifier_ms: float,
        turns: int,
        stats: EmbedStats,
    ) -> RouteTimings:
        return cls(
            sequence_ms=sequence_ms,
            embed_ms=embed_ms,
            hmm_ms=hmm_ms,
            classifier_ms=classifier_ms,
            total_ms=(time.perf_counter() - started) * 1000.0,
            turns=turns,
            embed_requested=stats.requested,
            embed_cached=stats.cached,
            embed_fetched=stats.fetched,
        )

    def log_fields(self) -> str:
        """Compact ``key=value`` rendering for one log line."""
        return (
            f"total_ms={self.total_ms:.1f} "
            f"sequence_ms={self.sequence_ms:.1f} "
            f"embed_ms={self.embed_ms:.1f} "
            f"hmm_ms={self.hmm_ms:.1f} "
            f"classifier_ms={self.classifier_ms:.1f} "
            f"turns={self.turns} "
            f"embed_requested={self.embed_requested} "
            f"embed_cached={self.embed_cached} "
            f"embed_fetched={self.embed_fetched}"
        )
