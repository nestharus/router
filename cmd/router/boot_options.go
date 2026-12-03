package main

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"weave-os/router/internal/config"
	"weave-os/router/internal/observability"
	"weave-os/router/internal/router/catalog"
	"weave-os/router/internal/router/policy"
)

func parseEnvInt(key string, fallback int) int {
	return parseEnvIntAtLeast(key, fallback, 1)
}

func parseEnvNonNegativeInt(key string, fallback int) int {
	return parseEnvIntAtLeast(key, fallback, 0)
}

func parseEnvIntAtLeast(key string, fallback, minimum int) int {
	raw := config.GetOr(key, "")
	if raw == "" {
		return fallback
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < minimum {
		observability.Get().Warn("Invalid env var; using default", "key", key, "value", raw, "default", fallback)
		return fallback
	}
	return n
}

func proxyRoutableModels(generic, providers map[string]struct{}, hmmWired bool) map[string]struct{} {
	if !hmmWired {
		return generic
	}
	out := catalog.HMMRoutingTargetSet(providers)
	if len(generic) == 0 {
		return out
	}
	for m := range generic {
		out[m] = struct{}{}
	}
	return out
}

func parseEnvFloat(key string, fallback float64) float64 {
	raw := config.GetOr(key, "")
	if raw == "" {
		return fallback
	}
	v, err := strconv.ParseFloat(raw, 64)
	if err != nil {
		observability.Get().Warn("Invalid env var; using default", "key", key, "value", raw, "default", fallback)
		return fallback
	}
	return v
}

func sseKeepaliveInterval() time.Duration {
	const defaultSec = 15
	raw := config.GetOr("ROUTER_SSE_KEEPALIVE_INTERVAL_SECONDS", "")
	if raw == "" {
		return defaultSec * time.Second
	}
	sec, err := strconv.Atoi(raw)
	if err != nil || sec < 0 {
		observability.Get().Warn("Invalid env var; using default", "key", "ROUTER_SSE_KEEPALIVE_INTERVAL_SECONDS", "value", raw, "default", defaultSec)
		return defaultSec * time.Second
	}
	return time.Duration(sec) * time.Second
}

func parseEnvDurationMs(key string, fallback time.Duration) time.Duration {
	raw := config.GetOr(key, "")
	if raw == "" {
		return fallback
	}
	ms, err := strconv.Atoi(raw)
	if err != nil || ms <= 0 {
		observability.Get().Warn("Invalid env var; using default", "key", key, "value", raw, "default_ms", fallback.Milliseconds())
		return fallback
	}
	return time.Duration(ms) * time.Millisecond
}

func parseEnvAttemptTimeoutMs(fallback time.Duration) time.Duration {
	if ms, err := strconv.Atoi(config.GetOr(hmmAttemptTimeoutEnv, "")); err == nil && ms == 0 {
		return 0
	}
	return parseEnvDurationMs(hmmAttemptTimeoutEnv, fallback)
}

func resolveDefaultBaselineModel() string {
	v, ok := os.LookupEnv("ROUTER_DEFAULT_BASELINE_MODEL")
	if !ok {
		return "claude-sonnet-4-5"
	}
	return strings.TrimSpace(v)
}

func resolveCompactionModel(summarizerProvider string) (string, error) {
	m := strings.TrimSpace(config.GetOr("ROUTER_COMPACTION_MODEL", policy.PrecompactionDefaultModel))
	if m == "" {
		return policy.PrecompactionDefaultModel, nil
	}
	if _, ok := catalog.ResolveBinding(m, map[string]struct{}{summarizerProvider: {}}); !ok {
		return "", fmt.Errorf("ROUTER_COMPACTION_MODEL %q has no %s catalog binding", m, summarizerProvider)
	}
	return m, nil
}

func resolveHardPinModel() (provider, model string, resolutionErr error) {
	configuredModel := strings.TrimSpace(config.GetOr("ROUTER_HARD_PIN_MODEL", ""))
	configuredProvider := strings.TrimSpace(config.GetOr("ROUTER_HARD_PIN_PROVIDER", ""))
	if configuredModel != "" {
		if configuredProvider == "" {
			configuredProvider = policy.UtilityHardPinDefaultProvider
		}
		return configuredProvider, configuredModel, nil
	}
	if configuredProvider != "" {
		return "", "", errors.New("ROUTER_HARD_PIN_PROVIDER requires ROUTER_HARD_PIN_MODEL")
	}
	return policy.UtilityHardPinDefaultProvider, policy.UtilityHardPinDefaultModel, nil
}
