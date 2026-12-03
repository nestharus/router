"""Value objects and posterior projections shared by live HMM inference."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from hmm_sidecar.classifier_package.bayes_hmm import BayesianStickyHDPHMM
from hmm_sidecar.classifier_package.conversation_sequence import (
    ELEMENT_KIND_SLOTS,
    USER_ELEMENT,
)
from hmm_sidecar.classifier_package.schemas import HMMStateSummary
from hmm_sidecar.classifier_package.serving_features import belief_dynamics_features


class AgentFlowSidecarError(RuntimeError):
    """Raised when the active agent_flow sidecar cannot produce a state."""


def _posterior_to_gamma(posterior: Any) -> np.ndarray:
    if hasattr(posterior, "gamma"):
        return np.asarray(posterior.gamma, dtype=float)
    if isinstance(posterior, tuple) and posterior:
        return np.asarray(posterior[0], dtype=float)
    raise AgentFlowSidecarError(
        f"unsupported active sidecar posterior payload: {type(posterior).__name__}"
    )


def _live_belief_dynamics(
    model: object,
    projected: np.ndarray,
) -> tuple[float, ...] | None:
    """Causal belief-dynamics features for the live prefix, if the HMM filters.

    The readout's ``gamma_row`` comes from smoothing, which at the last position
    of a prefix equals filtering -- but the belief *history* those features
    compare against does not, so they come from an explicit forward filter over
    the same projected prefix. Only the Gibbs-sampled model has that recursion,
    so an EM-fitted bundle reports nothing and the selector raises only if its
    classifier actually declares the block.
    """
    if not isinstance(model, BayesianStickyHDPHMM):
        return None
    beliefs, step_log_likelihoods = model.forward_filter_steps(projected)
    return tuple(
        float(value)
        for value in belief_dynamics_features(
            beliefs=beliefs,
            step_log_likelihoods=step_log_likelihoods,
            self_transition=model.self_transition_probabilities(),
        )
    )


@dataclass(frozen=True)
class InferTimings:
    """Wall-clock cost of each stage of one HMM inference, in milliseconds.

    Routing runs to completion before the upstream request is dispatched, so
    this time is prepended to the caller's wait for a first token. The stages
    are split because they have very different characters: ``embed_ms`` is a
    network round trip whose cost tracks how many documents missed the cache,
    while ``posterior_ms`` is local numpy work that tracks sequence length.
    Collapsed into one number, a regression in either is indistinguishable.

    ``embed_cache_misses`` is the one to watch. Every turn re-embeds the whole
    conversation, so a warm cache should leave only the newest document to
    fetch; a persistently high value means the cache is missing, and each
    process holds its own, so a session spread across replicas re-fetches
    documents another replica already has.

    Both counters describe the **process-local** cache specifically. When a
    caller configures ``embedding_cache_path``, a miss is handed to
    ``embed_texts``, which may still serve it from that on-disk cache without
    touching the provider — so a miss is "not already in memory", not
    "definitely a network call". Serving passes no cache path, which is why the
    two coincide there.

    ``embed_cache_evictions`` is the cache-thrashing signal: a FIFO evicting
    on every request under normal load looks identical to a healthy cache in
    every other field, so this counts it per-request instead of leaving it
    implicit in the cache-size vs. hit-rate relationship.

    Carries no text, ids, or model output — only durations and counts — so it
    is safe to log verbatim.
    """

    documents_ms: float
    embed_ms: float
    posterior_ms: float
    total_ms: float
    documents: int
    embed_cache_hits: int
    embed_cache_misses: int
    embed_inflight_joins: int
    embed_cache_evictions: int

    def log_fields(self) -> str:
        """Compact ``key=value`` rendering of the sub-stages, for one log line.

        Deliberately omits ``total_ms``: the caller already times the whole
        inference call and emits its own total, so including one here would put
        a duplicate key in the line and break naive parsers. ``total_ms``
        remains on the dataclass for programmatic callers.
        """
        return (
            f"documents_ms={self.documents_ms:.1f} "
            f"embed_ms={self.embed_ms:.1f} "
            f"posterior_ms={self.posterior_ms:.1f} "
            f"documents={self.documents} "
            f"embed_cache_hits={self.embed_cache_hits} "
            f"embed_cache_misses={self.embed_cache_misses} "
            f"embed_inflight_joins={self.embed_inflight_joins} "
            f"embed_cache_evictions={self.embed_cache_evictions}"
        )


@dataclass(frozen=True)
class AgentFlowHMMReadout:
    summary: HMMStateSummary
    bundle_version: str
    model_path: Path
    embedding_model: str
    sequence_contract: dict[str, Any]
    # Serving features for the v2 complexity classifier (route_selector).
    # All already in scope during ``ainfer_turns`` so route selection needs
    # no re-embed. ``prev_state`` follows the training convention: the
    # previous hard state, or the current state on the first turn.
    latest_embedding: tuple[float, ...] = ()
    embedding_prefix: tuple[tuple[float, ...], ...] = ()
    gamma_row: tuple[float, ...] = ()
    prev_state: int = 0
    prefix_length: int = 0
    # User rounds before the open one, within the live window.
    completed_rounds: int = 0
    # Causal belief dynamics over this prefix, or None when the loaded HMM
    # cannot filter. Only a classifier whose layout declares the block reads
    # them; see serving_features.belief_dynamics_features.
    belief_dynamics: tuple[float, ...] | None = None


@dataclass(frozen=True)
class LiveFlowTurn:
    """One live conversation timestep in the agent_flow sequence format."""

    turn_text: str
    categorical: tuple[float, ...] = ()


def completed_rounds(turns: Sequence[LiveFlowTurn]) -> int:
    user_slot = ELEMENT_KIND_SLOTS[USER_ELEMENT]
    user_elements = sum(
        1
        for turn in turns
        if len(turn.categorical) > user_slot and turn.categorical[user_slot] == 1.0
    )
    return max(user_elements - 1, 0)
