from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from hmm_sidecar.classifier_package.agent_flow_bundle import AgentFlowBundle
from hmm_sidecar.classifier_package.bayes_hmm import (
    BayesianStickyHDPHMM,
    _ParameterSample,
)
from hmm_sidecar.package_policy import PackagePolicy


def test_pinned_bundle_resolves_its_declared_model(tmp_path: Path) -> None:
    bundle = AgentFlowBundle(tmp_path, None, tmp_path, None)
    bundle._bundle = {"latent_model": {"model_path": "model.pkl"}}
    assert bundle.latent_model_path == tmp_path / "model.pkl"


def test_legacy_hmm_sample_computes_posterior() -> None:
    sample = _ParameterSample(
        startprob=np.array([1.0]),
        transmat=np.array([[1.0]]),
        means=np.array([[0.0]]),
        variances=np.array([[1.0]]),
        log_likelihood=-1.0,
    )
    hmm = BayesianStickyHDPHMM.__new__(BayesianStickyHDPHMM)
    hmm.__setstate__({"parameter_samples_": [sample]})
    posterior = hmm.posterior(np.array([[0.0], [0.1]]))
    np.testing.assert_allclose(posterior.gamma, [[1.0], [1.0]])
    assert np.isfinite(posterior.log_likelihood)
    beliefs, likelihoods = hmm.forward_filter_steps(np.array([[0.0], [0.1]]))
    np.testing.assert_allclose(beliefs[-1], posterior.gamma[-1])
    np.testing.assert_allclose(likelihoods.sum(), posterior.log_likelihood)
    np.testing.assert_allclose(hmm.self_transition_probabilities(), [1.0])


@pytest.mark.asyncio
async def test_degraded_classification_returns_zero_new_embedding_stats() -> None:
    async def classify(_payload):
        return (
            SimpleNamespace(
                turns=1,
                label="simple",
                probabilities={"simple": 1.0},
                confidence=1.0,
                margin=1.0,
                state_id=0,
                state_path=(0,),
                state_probabilities=(1.0,),
            ),
            None,
        )

    policy = PackagePolicy.__new__(PackagePolicy)
    policy.runtime = SimpleNamespace(classify=classify)
    policy.artifacts = SimpleNamespace(model_id="test-model", package_sha256="a" * 64)
    policy.classifier = SimpleNamespace(classes=("simple",))
    result, timings = await policy.classify_with_timings({"route_id": "test"})
    assert result.predicted_label == "simple"
    assert timings.embed_requested == 0
    assert timings.embed_cached == 0
    assert timings.embed_fetched == 0
