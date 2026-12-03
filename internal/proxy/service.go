package proxy

import (
	"context"
	"encoding/hex"
	"errors"
	"log/slog"
	"strings"

	"weave-os/router/internal/auth"
	"weave-os/router/internal/billing"
	"weave-os/router/internal/conversation"
	"weave-os/router/internal/credentials"
	"weave-os/router/internal/dispatch"
	"weave-os/router/internal/ingress"
	"weave-os/router/internal/observability"
	"weave-os/router/internal/providers"
	"weave-os/router/internal/requestcontext"
	"weave-os/router/internal/router"
	"weave-os/router/internal/router/bandswap"
	"weave-os/router/internal/router/continuity"
	"weave-os/router/internal/router/escalation/floor"
	"weave-os/router/internal/router/policy"
	"weave-os/router/internal/router/sessionpin"
	"weave-os/router/internal/routingpolicy"
	"weave-os/router/internal/routingpolicy/overrides"
	"weave-os/router/internal/telemetry"
	"weave-os/router/internal/telemetry/capture"
	"weave-os/router/internal/telemetry/turnrecord"
	"weave-os/router/internal/translate"

	"github.com/google/uuid"
)

type Service struct {
	recoveryProbes routingpolicy.RecoveryProbeLeases

	strategies                   map[router.Strategy]registeredStrategy
	engine                       *dispatch.Engine
	translationCompatibilityMode TranslationCompatibilityMode
	searchUse                    *searchUseTracker
	turnTelemetry                turnTelemetry
	translationMetrics           telemetry.TranslationMetrics
	pinStore                     sessionpin.Store
	escalation                   *floor.Helper
	lifecycle                    *conversation.Lifecycle
	captureMode                  capture.Mode
	captureMaxBytes              int
	redactor                     capture.Redactor
	routing                      *routingpolicy.Policy
	credentials                  credentials.Brokerage
	strategyServing

	rescueConfig dispatch.RescueConfig
	armDemotion  dispatch.ArmDemotionPolicy
	throttling   dispatch.Throttling
	ingress      ingress.Formats

	billing *billing.Service
	clock   auth.Clock
}

type registeredStrategy struct {
	router       router.Router
	unavailable  error
	capabilities policy.Capabilities
	outcomes     policy.OutcomeReporter
	feedback     policy.FeedbackReporter
}

type codexResponsesBodyContextKey struct{}

type nativeResponsesBodyContextKey struct{}

type responsesLastAnnouncedModelContextKey struct{}

type responsesReplayedModelContextKey struct{}

type nativeResponsesReasoningHashContextKey struct{}

type nativeResponsesToolHashContextKey struct{}

type responsesFooterEchoedContextKey struct{}

type codexTitleGenerationContextKey struct{}

type SessionDisabledProvidersContextKey struct{}

type SessionDemotedModelsContextKey struct{}

type ObservedOverflowModelsContextKey struct{}

type SessionCooldownModelsContextKey struct{}

type SessionCooldownProbeDeniedModelsContextKey struct{}

type SessionStrikeReadmitModelsContextKey struct{}

func usageBypassFromContext(ctx context.Context) (requestcontext.UsageBypassConfig, bool) {
	cfg, ok := ctx.Value(requestcontext.InstallationUsageBypassContextKey{}).(requestcontext.UsageBypassConfig)
	if !ok || !cfg.Enabled {
		return requestcontext.UsageBypassConfig{}, false
	}
	return cfg, true
}

func NewService(r router.Router, clients *dispatch.Clients, emitter telemetry.Emitter, pinStore sessionpin.Store, hardPinExplore bool, hardPinProvider, hardPinModel string, telemetryRepo turnrecord.TelemetryRepository) *Service {
	s := wireCredentialPorts(&Service{
		engine:                       dispatch.NewEngine(clients),
		translationCompatibilityMode: TranslationCompatibilityShadow,
		turnTelemetry:                turnTelemetry{emitter: emitter, repo: telemetryRepo, flags: TelemetryFlags{TurnSignalCapture: true, NativeAnthropicResponseSignals: true, NativeOpenAIResponseSignals: true}},
		ingress:                      ingress.New(0),
		pinStore:                     pinStore,
		lifecycle:                    conversation.NewLifecycle(),
		searchUse:                    newSearchUseTracker(),
		strategyServing:              strategyServing{continuityConfig: continuity.DefaultConfig(), hmmConfig: continuity.DefaultAuthoritativeConfig()},
		rescueConfig: dispatch.RescueConfig{
			SiblingFailover:             true,
			CyberRefusalRepin:           true,
			CyberRefusalRetry:           true,
			CyberRefusalFallbackModel:   "claude-sonnet-5",
			AnthropicServerSideFallback: true,
		},
	})
	s.routing = routingpolicy.New(nil).WithHardPins(overrides.HardPins{Explore: hardPinExplore, Provider: hardPinProvider, Model: hardPinModel}).WithPrefixTrimFreeSwitch(true)
	s.escalationHelper()
	if r == nil {
		return s
	}
	return registerPolicyStrategy(s, policy.StrategySpec{Strategy: router.StrategyHMMEmbedding, Router: r, Unavailable: router.ErrHMMUnavailable})
}

func withBandSwap(s *Service, enabled bool) *Service {
	if !enabled {
		s.bandSwap = nil
		return s
	}
	clf, err := bandswap.New()
	if err != nil {
		observability.Get().Error("band swap head failed to load; per-turn swap disabled", "err", err)
		s.bandSwap = nil
		return s
	}
	s.bandSwap = clf
	return s
}

func forcedReasoningEffort(model string, escalate bool) string {
	if strings.HasPrefix(model, "grok-") {
		return "low"
	}
	switch {
	case strings.HasPrefix(model, "gpt-5"):
		if escalate {
			return "high"
		}
		return "low"
	case strings.HasPrefix(model, "gemini-3"):
		return "low"
	default:
		return ""
	}
}

type HardPinRequest = overrides.HardPinRequest

type HardPinResolver = overrides.HardPinResolver

func (s *Service) InferenceExecutor() *dispatch.Executor {
	return s.engine.Executor()
}

func (s *Service) usageRequired() bool {
	return s.pinStore != nil || s.turnTelemetry.emitter != nil || s.turnTelemetry.repo != nil || s.billing != nil
}

func gatewayResponsesKey(ctx context.Context, provider string) string {
	if !providers.IsGateway(provider) {
		return ""
	}
	return requestcontext.EffectiveBaseURL(ctx, provider)
}

func gatewayModelKey(endpoint, provider, model string) string {
	if !providers.IsGateway(provider) || model == "" {
		return ""
	}
	endpoint = strings.TrimRight(endpoint, "/")
	if endpoint == "" {
		endpoint = provider
	}
	return endpoint + "|" + model
}

func rememberGatewayLacksModel(ctx context.Context, engine *dispatch.Engine, provider, model string) {
	key := gatewayModelKey(requestcontext.EffectiveBaseURL(ctx, ""), provider, model)
	if key == "" {
		return
	}
	engine.RememberGatewayLacksModel(key)
}

func (s *Service) newTelemetryRecorder() telemetry.Recorder {
	if s.turnTelemetry.emitter == nil {
		return nil
	}
	return s.turnTelemetry.emitter.NewRecorder()
}

var ErrProviderNotConfigured = dispatch.ErrProviderNotConfigured

var stripRoutingMarkerFromMessages = translate.StripRoutingMarkerFromMessages

func (s *Service) provider(name string) (providers.Client, error) {
	return s.engine.Clients().Client(name)
}

func (s *Service) Clients() *dispatch.Clients {
	return s.engine.Clients()
}

func upstreamStatus(err error) int { return providers.UpstreamStatus(err) }

func finalizeAfterProxy(proxyErr error, fn func() error) error {
	var statusErr *providers.UpstreamStatusError
	isStatus := errors.As(proxyErr, &statusErr)
	if proxyErr != nil && !isStatus {
		return proxyErr
	}
	finErr := fn()
	if isStatus {
		return proxyErr
	}
	return finErr
}

func logUpstreamBody(log *slog.Logger, sessionKey [sessionpin.SessionKeyLen]byte, decision router.Decision, feats translate.RoutingFeatures, body []byte) {
	log.Info("upstream prepared request",
		"session_key", hex.EncodeToString(sessionKey[:8]),
		"decision_model", decision.Model,
		"decision_provider", decision.Provider,
		"message_count", feats.MessageCount,
		"body_len", len(body),
	)
}

func (s *Service) repinOffRefusingModel(ctx context.Context, strategy router.Strategy, sessionKey [sessionpin.SessionKeyLen]byte, role string, served router.Decision, category, avoidProvider string) {
	if s.pinStore == nil {
		return
	}
	if !s.rescueConfig.CyberRefusalRepinEnabled(ctx) {
		return
	}
	installationID := requestcontext.InstallationIDFromContext(ctx)
	if installationID == uuid.Nil {
		return
	}
	if sessionKey == ([sessionpin.SessionKeyLen]byte{}) {
		return
	}
	if strings.HasPrefix(served.Reason, translate.ReasonUserForceModel) {
		return
	}
	log := observability.FromContext(ctx)
	fbModel, fbProvider, ok := s.cyberRefusalFallback(ctx, strategy, sessionKey, role, served, avoidProvider)
	if !ok {
		log.Warn("safety refusal observed but no distinct fallback model available; not re-pinning",
			"from_model", served.Model, "fallback_model", fbModel, "refusal_category", category)
		return
	}
	if err := routingpolicy.NewSessionPins(s.pinStore, s.clock.Now, strategy).WriteRepin(ctx, installationID, sessionKey, role, fbProvider, fbModel, reasonCyberRefusalRepin); err != nil {
		log.Error("cyber-refusal re-pin: pin upsert failed", "err", err, "from_model", served.Model, "to_model", fbModel)
		return
	}
	log.Info("safety refusal — re-pinned session off refusing model",
		"session_key", conversation.ShortSessionKey(sessionKey),
		"refusal_category", category,
		"from_model", served.Model,
		"to_model", fbModel,
		"to_provider", fbProvider)
}
