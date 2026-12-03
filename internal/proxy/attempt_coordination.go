package proxy

import (
	"context"
	"fmt"
	"net/http"

	"weave-os/router/internal/billing"
	"weave-os/router/internal/credentials"
	"weave-os/router/internal/dispatch"
	"weave-os/router/internal/providers"
	"weave-os/router/internal/requestcontext"
	"weave-os/router/internal/router"
	"weave-os/router/internal/router/candidates"
	"weave-os/router/internal/router/continuity"
	"weave-os/router/internal/routingpolicy"
	"weave-os/router/internal/subscriptions"
	"weave-os/router/internal/telemetry"
	"weave-os/router/internal/translate"

	"github.com/google/uuid"
)

func (s *Service) anthropicNativeAttempt(
	env *translate.RequestEnvelope,
	r *http.Request,
	prep providers.PreparedRequest,
	sink http.ResponseWriter,
	preludeBuf *preludeBuffer,
	preludeState *requestNoticeStream,
	streamCut *dispatch.StreamCutObserver,
	notice translate.RouterNotice,
	setExtractor func(*telemetry.UsageExtractor),
	setStreamCost func(router.Decision, bool, func() bool),
) dispatch.UpstreamAttempt {
	return func(actx context.Context, d router.Decision, p dispatch.Upstream) error {
		requestCacheTTL1h := func() bool { return translate.AnthropicRequestCacheTTL1h(prep.Body) }
		setStreamCost(d, false, requestCacheTTL1h)
		attemptSink, noticeErr := preludeState.prepare(actx, sink, preludeBuf, translate.FormatAnthropic, env.Stream(), reconnectNoticeForAttempt(actx, r.Header, notice))
		if noticeErr != nil {
			return fmt.Errorf("emit Anthropic router notice: %w", noticeErr)
		}
		ex, proxyWriter := s.turnTelemetry.newUsageExtractor(attemptSink, d.Provider)
		ex.SetRequestCacheTTL1h(requestCacheTTL1h)
		setExtractor(ex)
		var terminal *dispatch.StreamTerminalObserver
		if env.Stream() {
			terminal = dispatch.NewStreamTerminalObserver(proxyWriter, dispatch.NativeStreamAnthropic)
			proxyWriter = terminal
		}
		if preludeBuf != nil {
			preludeBuf.Seal()
		}
		toolNames := translate.NewAnthropicToolNameWriter(proxyWriter, prep.ResponseToolNames)
		err := p.Proxy(actx, d, prep, streamCut.Attach(toolNames), r)
		err = finalizeAfterProxy(err, toolNames.Finalize)
		if err == nil && terminal != nil {
			err = terminal.StreamErr()
		}
		if err != nil && env.Stream() && preludeBuf.Committed() {
			streamCut.NoteCut(err)
			err = emitAnthropicSSEErrorEvent(sink, attributeStreamError(actx, d.Provider, err))
		}
		return err
	}
}

func stickyStateRole(res routingpolicy.TurnRoute) string {
	if res.StickyHit && res.StickyRole != "" {
		return res.StickyRole
	}
	return res.PinRole
}

func isHMMTurn(ports continuity.StrategyPorts, res routingpolicy.TurnRoute) bool {
	return isHMMDecision(ports, res.Decision) || isHMMDecision(ports, res.Fresh)
}

func (s *Service) enabledProvidersForRequest(ctx context.Context, surfaceProvider string, headers http.Header) map[string]struct{} {
	subscriptionLanes := make(map[string]struct{}, 2)
	if credentials.SubscriptionCredsFromToken(credentials.AnthropicSubscriptionFromContext(ctx)) != nil ||
		credentials.ManagedSubscriptionEnrolled(ctx, subscriptions.ProviderClaude) && s.supportsSubscriptionTransport(providers.ProviderAnthropic) {
		subscriptionLanes[providers.ProviderAnthropic] = struct{}{}
	}
	if credentials.CodexSubscriptionFromContext(ctx) != nil ||
		credentials.ManagedSubscriptionEnrolled(ctx, subscriptions.ProviderCodex) && !credentials.CodexChatEndpoint(ctx) && s.supportsSubscriptionTransport(providers.ProviderOpenAI) {
		subscriptionLanes[providers.ProviderOpenAI] = struct{}{}
	}
	return s.credentials.EnabledProviders(credentials.EligibilityRequest{
		Registered:                    s.engine.Clients().NameSet(),
		SurfaceProvider:               surfaceProvider,
		Headers:                       headers,
		ExternalKeys:                  credentials.ExternalKeysFromContext(ctx),
		RouterKeyAuthed:               requestcontext.InstallationIDFromContext(ctx) != (uuid.UUID{}),
		SubscriptionLanes:             subscriptionLanes,
		InstallationExcludedProviders: installationExcludedProvidersFromContext(ctx),
		SessionDisabledProviders:      sessionDisabledProvidersFromContext(ctx),
	})
}

func (s *Service) openAIPaidCredentialAvailable(ctx context.Context, headers http.Header) bool {
	if billing.WeaveCreditsDeniedFromContext(ctx) {
		return credentials.UsableBYOK(ctx, providers.ProviderOpenAI) != nil
	}
	return s.credentials.HasOpenAIInfrastructureCredential(ctx, headers, s.engine.Clients().Has)
}

func (s *Service) excludeCodexOAuthOnlyModels(
	ctx context.Context,
	headers http.Header,
	enabledProviders map[string]struct{},
	excluded map[string]struct{},
) map[string]struct{} {
	_, codexAvailable := credentials.SubscriptionServableProviders(ctx, headers)[providers.ProviderOpenAI]
	if !codexAvailable || (!paidFallbackForbiddenFor(ctx, providers.ProviderOpenAI) && s.openAIPaidCredentialAvailable(ctx, headers)) {
		return excluded
	}
	return candidates.ExcludeCodexOAuthOnlyModels(enabledProviders, excluded)
}
