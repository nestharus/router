package proxy

import (
	"context"
	"net/http"
	"slices"
	"time"

	"weave-os/router/internal/auth"
	"weave-os/router/internal/billing"
	"weave-os/router/internal/credentials"
	"weave-os/router/internal/flags"
	"weave-os/router/internal/ingress"
	"weave-os/router/internal/providers"
	"weave-os/router/internal/requestcontext"
	"weave-os/router/internal/router"
	"weave-os/router/internal/router/candidates"
	"weave-os/router/internal/router/catalog"
	"weave-os/router/internal/routingpolicy"
	"weave-os/router/internal/subscriptions"
	"weave-os/router/internal/subscriptions/entitlement"
)

func installationExcludedModelsFromContext(ctx context.Context) []string {
	v := ctx.Value(requestcontext.InstallationExcludedModelsContextKey{})
	if v == nil {
		return nil
	}
	out, _ := v.([]string)
	return out
}

func installationAllowedModelsFromContext(ctx context.Context) []string {
	v := ctx.Value(requestcontext.InstallationAllowedModelsContextKey{})
	if v == nil {
		return nil
	}
	out, _ := v.([]string)
	return out
}

func installationSubscriptionModelsWhenActiveFromContext(ctx context.Context) []string {
	v := ctx.Value(requestcontext.InstallationSubscriptionModelsWhenActiveContextKey{})
	if v == nil {
		return nil
	}
	out, _ := v.([]string)
	return out
}

func installationSubscriptionModelsWhenInactiveFromContext(ctx context.Context) []string {
	out, _ := ctx.Value(requestcontext.InstallationSubscriptionModelsWhenInactiveContextKey{}).([]string)
	if openRouterOverflowEnabled(ctx) {
		return openRouterOverflowModels(out)
	}
	return out
}

func allowedModelsForRequest(ctx context.Context) map[string]struct{} {
	if planHasDedicatedServingPolicy(ctx) && !subscriptionStateModelsEnabled(ctx) {
		return nil
	}
	return candidates.IntersectAllowed(installationAllowedModelSet(ctx), requestAllowedModelSet(ctx))
}

func installationAllowedModelSet(ctx context.Context) map[string]struct{} {
	var allowed map[string]struct{}
	if !planHasDedicatedServingPolicy(ctx) || subscriptionStateModelsEnabled(ctx) {
		if base := installationAllowedModelsFromContext(ctx); len(base) > 0 {
			allowed = candidates.ModelSet(base)
		}
	}
	if !subscriptionStateModelsEnabled(ctx) {
		return allowed
	}
	stateModels, hasSelectedStateModels := ctx.Value(subscriptionStateAllowedModelsKey{}).(map[string]struct{})
	if !hasSelectedStateModels {
		return allowed
	}
	if stateModels == nil {
		stateModels = make(map[string]struct{})
	}
	return candidates.IntersectAllowed(allowed, stateModels)
}

func modelPermittedByAllowlist(ctx context.Context, model string) bool {
	allowed := installationAllowedModelSet(ctx)
	if allowed == nil {
		return true
	}
	_, ok := allowed[model]
	return ok
}

func (s *Service) routableUniverse() map[string]struct{} {
	return candidates.RoutableUniverse(s.routing.AvailableModels())
}

func hideTerminalSurfacesForRequest(ctx context.Context) bool {
	return ingress.TerminalSurfacesHidden(ctx)
}

func routingKnobsForRequest(ctx context.Context) *router.Overrides {
	if planHasDedicatedServingPolicy(ctx) {
		return nil
	}
	if k := router.RoutingKnobsFromContext(ctx); k != nil {
		return k
	}
	if v, ok := ctx.Value(requestcontext.InstallationRoutingKnobsContextKey{}).(*router.Overrides); ok {
		return v
	}
	return nil
}

func (s *Service) excludedModelsForRequest(ctx context.Context) map[string]struct{} {
	return s.excludedModelsFor(ctx, allowedModelsForRequest(ctx))
}

func (s *Service) policyExcludedModels(ctx context.Context) map[string]struct{} {
	return s.excludedModelsFor(ctx, installationAllowedModelSet(ctx))
}

func (s *Service) excludedModelsFor(ctx context.Context, allowed map[string]struct{}) map[string]struct{} {
	return candidates.ExcludedModels(candidates.ExclusionSources{
		Override:             s.routing.ExcludedModelsOverride(),
		ProductIneligible:    s.productIneligibleModels(ctx),
		InstallationExcluded: installationExcludedModelsFromContext(ctx),
		Allowed:              allowed,
		Available:            s.routing.AvailableModels(),
		GatewayUnserved:      func() map[string]struct{} { return s.gatewayUnservedModelsForRequest(ctx) },
	})
}

func (s *Service) productIneligibleModels(ctx context.Context) map[string]struct{} {
	return candidates.ModelSet(catalog.IneligibleIDs(entitlement.ModelBoundaryFromContext(ctx)))
}

func installationExcludedProvidersFromContext(ctx context.Context) []string {
	if planHasDedicatedServingPolicy(ctx) && !subscriptionStateModelsEnabled(ctx) {
		return nil
	}
	v := ctx.Value(requestcontext.InstallationExcludedProvidersContextKey{})
	if v == nil {
		return nil
	}
	out, _ := v.([]string)
	return out
}

func sessionDisabledProvidersFromContext(ctx context.Context) []string {
	v := ctx.Value(SessionDisabledProvidersContextKey{})
	if v == nil {
		return nil
	}
	out, _ := v.([]string)
	return out
}

func sessionDemotedModelsFromContext(ctx context.Context) []string {
	v := ctx.Value(SessionDemotedModelsContextKey{})
	if v == nil {
		return nil
	}
	out, _ := v.([]string)
	return out
}

func observedOverflowModelsFromContext(ctx context.Context) []string {
	out, _ := ctx.Value(ObservedOverflowModelsContextKey{}).([]string)
	return out
}

func sessionStrikeReadmitModelsFromContext(ctx context.Context) []string {
	out, _ := ctx.Value(SessionStrikeReadmitModelsContextKey{}).([]string)
	return out
}

func sessionCooldownModelsFromContext(ctx context.Context) map[string]time.Time {
	v := ctx.Value(SessionCooldownModelsContextKey{})
	if v == nil {
		return nil
	}
	out, _ := v.(map[string]time.Time)
	return out
}

func (s *Service) excludedProvidersForRequest(ctx context.Context) map[string]struct{} {
	return s.credentials.ExcludedProviders(installationExcludedProvidersFromContext(ctx), sessionDisabledProvidersFromContext(ctx))
}

func installationPreferredModelsFromContext(ctx context.Context) []string {
	v := ctx.Value(requestcontext.InstallationPreferredModelsContextKey{})
	if v == nil {
		return nil
	}
	out, _ := v.([]string)
	return out
}

func installationFastModeModelsFromContext(ctx context.Context) []string {
	if planHasDedicatedServingPolicy(ctx) {
		return nil
	}
	v := ctx.Value(requestcontext.InstallationFastModeModelsContextKey{})
	if v == nil {
		return nil
	}
	out, _ := v.([]string)
	return out
}

func preferredModelsForRequest(ctx context.Context) []string {
	var subscriptionModels, installationPreferred []string
	if subscriptionStateModelsEnabled(ctx) {
		subscriptionModels = installationSubscriptionModelsWhenActiveFromContext(ctx)
	}
	if !planHasDedicatedServingPolicy(ctx) {
		installationPreferred = installationPreferredModelsFromContext(ctx)
	}
	return candidates.PreferredModels(subscriptionModels, installationPreferred)
}

func clusterArmOverridesForRequest(ctx context.Context) map[string][]string {
	if planHasDedicatedServingPolicy(ctx) {
		if !flags.BoolOr(ctx, flags.KeyPlanUserClusterLists, false) {
			return nil
		}
		return routingpolicy.MergeClusterOverrides(nil, auth.UserClusterModelListsFrom(ctx))
	}
	v := ctx.Value(requestcontext.ClusterModelListsContextKey{})
	keyScoped, _ := v.(map[string][]string)
	userScoped := auth.UserClusterModelListsFrom(ctx)
	return routingpolicy.MergeClusterOverrides(keyScoped, userScoped)
}

func memberSelectedModel(ctx context.Context, model string) bool {
	if !flags.BoolOr(ctx, flags.KeyPlanUserClusterLists, false) || billing.SubscriptionOnlyFromContext(ctx) && !credentials.LinkedFirst(ctx) {
		return false
	}
	for _, models := range auth.UserClusterModelListsFrom(ctx) {
		if slices.Contains(models, model) {
			return true
		}
	}
	return false
}

func planHasDedicatedServingPolicy(ctx context.Context) bool {
	identity, managed := requestcontext.ServingIdentityFromContext(ctx)
	return managed && entitlement.PlanHasServingProfile(entitlement.Plan(identity.Plan))
}

const contextWindowOutputReserve = 8_000

const extendedContextTriggerTokens = 140_000

func shouldEnableExtendedContext(est, outputReserve int) bool {
	return est+outputReserve > extendedContextTriggerTokens
}

func subscriptionProvidersForRequest(ctx context.Context) map[string]struct{} {
	available := map[string]struct{}{}
	if credentials.SubscriptionRoutingDisabledForRequest(ctx) || credentials.SubscriptionFundingOutOfPlayForRequest(ctx) {
		return available
	}
	if !credentials.ClaudeSubscriptionSuppressed(ctx) && (credentials.AnthropicSubscriptionFromContext(ctx) != "" || credentials.ManagedSubscriptionEnrolled(ctx, subscriptions.ProviderClaude)) {
		available[providers.ProviderAnthropic] = struct{}{}
	}
	if !credentials.CodexSubscriptionSuppressed(ctx) && (credentials.OpenAISubscriptionFromContext(ctx) != "" || credentials.ManagedSubscriptionEnrolled(ctx, subscriptions.ProviderCodex)) {
		available[providers.ProviderOpenAI] = struct{}{}
	}
	return available
}

func (s *Service) avoidCodexOnChatEndpoint(ctx context.Context, provider, model string, endpointResponses bool, headers http.Header) (context.Context, error) {
	if provider != providers.ProviderOpenAI || endpointResponses ||
		credentials.SubscriptionRoutingDisabledForRequest(ctx) || credentials.SubscriptionFundingOutOfPlayForRequest(ctx) {
		return ctx, nil
	}
	personalSubscription := credentials.ServedOnCodexSubscription(credentials.ResolveAndInjectCredentials(ctx, provider, model, headers))
	managedSubscription := credentials.ManagedSubscriptionCanServe(ctx, provider, model)
	if !personalSubscription && !managedSubscription {
		return ctx, nil
	}
	if !s.openaiFallbackKeyAvailable(ctx) {
		return nil, credentials.SubscriptionOnlyUnavailable(ctx)
	}
	return credentials.WithCodexChatEndpoint(ctx), nil
}

func codexResponsesRequest(ctx context.Context, headers http.Header) bool {
	if credentials.SubscriptionRoutingDisabledForRequest(ctx) || credentials.SubscriptionFundingOutOfPlayForRequest(ctx) {
		return false
	}
	if credentials.CodexSubscriptionFromContext(ctx) != nil {
		return true
	}
	if c := requestcontext.ExtractClientCredentials(providers.ProviderOpenAI, headers); c != nil && c.OAuth && !credentials.ByokFirst(ctx, providers.ProviderOpenAI) {
		return true
	}
	return false
}
