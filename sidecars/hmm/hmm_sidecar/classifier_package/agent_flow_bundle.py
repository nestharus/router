"""Pinned bundle contract, model materialization and state cards."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from hmm_sidecar.classifier_package.agent_flow_readout import AgentFlowSidecarError
from hmm_sidecar.classifier_package.codebook import CachedLatentModel
from hmm_sidecar.classifier_package.pickle_compat import load_latent_model
from hmm_sidecar.classifier_package.state_representation import (
    GEMINI_CANONICAL_V1,
    GEMINI_EMBEDDING_REPRESENTATIONS,
    ROUTER_REPRESENTATIONS,
    SequenceRepresentation,
    StateEncoderContract,
    get_state_encoder_contract,
    resolve_sequence_representation,
)

DEFAULT_CURRENT_MODEL_PATH = Path("ml_dev/agent_flow/gold_models/current.json")
SUPPORTED_HMM_BASELINES = {"full_bayes_sticky_hdp_hmm", "sticky_hdp_hmm"}


class AgentFlowBundle:
    def __init__(
        self,
        workweave_dir: Path,
        current_model_path: Path | None,
        bundle_dir: Path | None,
        state_encoder_contract: StateEncoderContract | None,
    ) -> None:
        self.workweave_dir = workweave_dir
        self.current_model_path = self._resolve_path(
            current_model_path or DEFAULT_CURRENT_MODEL_PATH
        )
        self._explicit_bundle_dir = (
            self._resolve_path(bundle_dir) if bundle_dir is not None else None
        )
        self._package_state_encoder = state_encoder_contract
        self._current: dict[str, Any] | None = None
        self._bundle: dict[str, Any] | None = None
        self._state_cards: dict[int, dict[str, Any]] | None = None
        self._latent_model: CachedLatentModel | None = None

    @property
    def current(self) -> dict[str, Any]:
        raise NotImplementedError(
            "unsupported by the served Gemini per-message raw-V5 profile"
        )

    @property
    def bundle_version(self) -> str:
        if self._explicit_bundle_dir is not None:
            value = self.bundle.get("bundle_version")
            return str(value) if value else self._explicit_bundle_dir.name
        value = self.current.get("current_sidecar_bundle_version") or self.current.get(
            "current_gold_model_version"
        )
        if not isinstance(value, str) or not value:
            raise AgentFlowSidecarError(
                f"current model file missing sidecar bundle version: {self.current_model_path}"
            )
        return value

    @property
    def bundle_dir(self) -> Path:
        if self._explicit_bundle_dir is not None:
            return self._explicit_bundle_dir
        return self.current_model_path.parent / self.bundle_version

    @property
    def bundle(self) -> dict[str, Any]:
        if self._bundle is None:
            self._bundle = _read_json_object(self.bundle_dir / "bundle.json")
        return self._bundle

    @property
    def sequence_contract(self) -> dict[str, Any]:
        contract = self.bundle.get("sequence_contract")
        if not isinstance(contract, dict):
            raise AgentFlowSidecarError(
                f"active bundle missing sequence_contract: {self.bundle_dir / 'bundle.json'}"
            )
        return contract

    @property
    def sequence_representation(self) -> SequenceRepresentation:
        raw = (
            self.bundle.get("sequence_representation")
            or self.sequence_contract.get("representation")
            or GEMINI_CANONICAL_V1.value
        )
        try:
            return resolve_sequence_representation(str(raw))
        except ValueError as exc:
            raise AgentFlowSidecarError(
                f"active bundle has an invalid sequence representation: {raw!r}"
            ) from exc

    def _uses_implicit_legacy_gemini_contract(self) -> bool:
        """Return whether this is the original pre-contract Gemini format.

        Gemini canonical bundles existed before state-encoder contracts were
        copied into bundle, sequence, and latent-model metadata.  Their
        sequence representation still identifies the encoder format, so later
        representations must not make those immutable artifacts unloadable.
        A partially populated contract is not legacy and remains invalid.
        """

        return (
            self.sequence_representation is GEMINI_CANONICAL_V1
            and self.bundle.get("state_encoder_contract") is None
            and self.sequence_contract.get("state_encoder_contract") is None
            and self.bundle.get("state_encoder_contract_sha256") is None
            and self.sequence_contract.get("state_encoder_contract_sha256") is None
        )

    @property
    def state_encoder_contract(self) -> StateEncoderContract:
        if self._package_state_encoder is not None:
            return self._package_state_encoder
        return get_state_encoder_contract(self.sequence_representation)

    @property
    def state_service_contract(self) -> dict[str, object] | None:
        raise NotImplementedError(
            "unsupported by the served Gemini per-message raw-V5 profile"
        )

    @property
    def state_service_contract_sha256(self) -> str | None:
        raise NotImplementedError(
            "unsupported by the served Gemini per-message raw-V5 profile"
        )

    @property
    def embedding_model(self) -> str:
        value = self.bundle.get("embedding_model") or self.sequence_contract.get(
            "embedding_model"
        )
        if not value:
            state_encoder = self.sequence_contract.get("state_encoder")
            if isinstance(state_encoder, dict):
                value = state_encoder.get("model")
        if not isinstance(value, str) or not value:
            raise AgentFlowSidecarError("active bundle missing state encoder model")
        if (
            self.sequence_representation in ROUTER_REPRESENTATIONS
            and value != self.state_encoder_contract.model_id
        ):
            raise AgentFlowSidecarError(
                "raw V5 bundle embedding model does not match its "
                "state encoder contract"
            )
        return value

    @property
    def latent_model_path(self) -> Path:
        latent = self.bundle.get("latent_model")
        if not isinstance(latent, dict):
            raise AgentFlowSidecarError("active bundle missing latent_model block")
        raw = latent.get("model_path")
        if not isinstance(raw, str) or not raw:
            raise AgentFlowSidecarError("active bundle missing latent model path")
        base = self.bundle_dir.resolve()
        relative = Path(raw)
        resolved = (base / relative).resolve()
        if relative.is_absolute() or not resolved.is_relative_to(base):
            raise AgentFlowSidecarError(
                "latent model path must remain inside its bundle"
            )
        return resolved

    @property
    def latent_model(self) -> CachedLatentModel:
        if self._latent_model is None:
            with self.latent_model_path.open("rb") as handle:
                payload = load_latent_model(handle)
            if not isinstance(payload, CachedLatentModel):
                raise AgentFlowSidecarError(
                    f"invalid active sidecar latent model: {self.latent_model_path}"
                )
            if payload.baseline not in SUPPORTED_HMM_BASELINES:
                raise AgentFlowSidecarError(
                    "active local sidecar must be one of "
                    f"{sorted(SUPPORTED_HMM_BASELINES)}, "
                    f"got {payload.baseline!r}"
                )
            if self.sequence_representation in (
                *GEMINI_EMBEDDING_REPRESENTATIONS,
                *ROUTER_REPRESENTATIONS,
            ):
                latent_contract_sha256 = payload.model_info.get(
                    "state_encoder_contract_sha256"
                )
                expected_contract_sha256 = self.state_encoder_contract.sha256
                legacy_implicit_contract = self._uses_implicit_legacy_gemini_contract()
                if (
                    legacy_implicit_contract
                    and latent_contract_sha256 not in (None, expected_contract_sha256)
                ) or (
                    not legacy_implicit_contract
                    and latent_contract_sha256 != expected_contract_sha256
                ):
                    raise AgentFlowSidecarError(
                        "Gemini latent model state encoder contract does not "
                        "match its bundle"
                    )
            self._latent_model = payload
        return self._latent_model

    @property
    def state_cards(self) -> dict[int, dict[str, Any]]:
        if self._state_cards is None:
            cards_path = self.bundle_dir / "cards" / "state_cards.json"
            payload = json.loads(cards_path.read_text(encoding="utf-8"))
            if not isinstance(payload, list):
                raise AgentFlowSidecarError(f"invalid state cards: {cards_path}")
            cards: dict[int, dict[str, Any]] = {}
            for item in payload:
                if isinstance(item, dict) and isinstance(item.get("state_id"), int):
                    cards[int(item["state_id"])] = item
            self._state_cards = cards
        return self._state_cards

    def _resolve_path(self, path: Path) -> Path:
        if path.is_absolute():
            return path
        return self.workweave_dir / path


def _read_json_object(path: Path) -> dict[str, Any]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict):
        raise AgentFlowSidecarError(f"expected JSON object: {path}")
    return payload
