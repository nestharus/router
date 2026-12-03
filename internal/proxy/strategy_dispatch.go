package proxy

import (
	"context"
	"fmt"
	"time"

	"weave-os/router/internal/requestcontext"
	"weave-os/router/internal/router"
	"weave-os/router/internal/router/candidates"
	"weave-os/router/internal/router/policy"
	"weave-os/router/internal/routingpolicy"
	"weave-os/router/internal/subscriptions/entitlement"

	"github.com/google/uuid"
)

const policyOutcomeReportTimeout = 2 * time.Second
const policyFeedbackReportTimeout = 2 * time.Second
const policyOutcomeResponseMaxBytes = 256 * 1024

type policyOutcomeResponse struct {
	Body      []byte
	Truncated bool
}

func registerPolicyStrategy(s *Service, spec policy.StrategySpec) *Service {
	if spec.Strategy == "" {
		return s
	}
	if s.strategies == nil {
		s.strategies = make(map[router.Strategy]registeredStrategy)
	}
	registered := registeredStrategy{
		router:       spec.Router,
		unavailable:  spec.Unavailable,
		capabilities: spec.Capabilities,
	}
	registered.outcomes, _ = spec.Router.(policy.OutcomeReporter)
	registered.feedback, _ = spec.Router.(policy.FeedbackReporter)
	s.strategies[spec.Strategy] = registered
	return s
}

func (s *Service) authoritativePerTurnSelection(ctx context.Context, strategy router.Strategy) bool {
	if s == nil {
		return false
	}
	capabilities, ok := NewRoutingCatalog(s).PolicyCapabilitiesForRequest(ctx, strategy)
	return ok && capabilities.AuthoritativePerTurnSelection
}

func (s *Service) routeFor(ctx context.Context, strategy router.Strategy, req router.Request) (router.Decision, error) {
	var err error
	if denied, _ := ctx.Value(SessionCooldownProbeDeniedModelsContextKey{}).([]string); len(denied) > 0 {
		for _, model := range denied {
			req.Candidates.ExcludedModels = candidates.ExcludingModel(req.Candidates.ExcludedModels, model)
		}
	}
	req, err = s.applyTranslationPlan(ctx, req)
	if err != nil {
		return router.Decision{}, err
	}
	ctx, decision, passthrough, err := s.passthroughDecision(ctx, req)
	if passthrough {
		return decision, err
	}
	req = s.withPolicyRequestContext(ctx, req)
	return s.routeWithStrategy(ctx, strategy, req)
}

func (s *Service) routeWithStrategy(ctx context.Context, strategy router.Strategy, req router.Request) (router.Decision, error) {
	decision, err := s.routeWithStrategyUnchecked(ctx, strategy, req)
	if err != nil {
		return decision, err
	}
	if decision, err = eligibleStrategyDecision(ctx, strategy, req, decision); err != nil {
		return router.Decision{}, err
	}
	if pin, pinned := router.HonouredPolicyPin(ctx); pinned && (decision.Metadata == nil || !decision.Metadata.PolicyPinHonoured) {
		return router.Decision{}, fmt.Errorf("strategy %q cannot serve policy pin %s: %w", strategy, pin, router.ErrPolicyPinUnavailable)
	}
	return decision, nil
}

func (s *Service) routeWithStrategyUnchecked(ctx context.Context, strategy router.Strategy, req router.Request) (router.Decision, error) {
	registered, ok := s.strategies[strategy]
	if !ok || registered.router == nil {
		unavailable := router.StrategyUnavailableError(strategy)
		if ok && registered.unavailable != nil {
			unavailable = registered.unavailable
		}
		return router.Decision{}, fmt.Errorf("strategy %q requested but no router configured: %w", strategy, unavailable)
	}
	if s.strategyPorts.Ownership.Owns(strategy) && req.ConversationMessages != nil && !routingpolicy.HasTextUserBoundary(req.ConversationMessages) {
		req.Unscorable = true
	}
	return registered.router.Route(ctx, req)
}

func (s *Service) withPolicyRequestContext(ctx context.Context, req router.Request) router.Request {
	req.Candidates.AutomaticExcludedModels = candidates.MergeExcludedModels(req.Candidates.AutomaticExcludedModels, s.globalAutomaticExcludedModels(ctx))
	req.ProductEligibility = entitlement.ModelBoundaryFromContext(ctx)
	req.Candidates.ExcludedModels = candidates.MergeExcludedModels(req.Candidates.ExcludedModels, s.productIneligibleModels(ctx))
	req.OrganizationID, _ = ctx.Value(requestcontext.ExternalIDContextKey{}).(string)
	req.InstallationID = ""
	if installationID := requestcontext.InstallationIDFromContext(ctx); installationID != uuid.Nil {
		req.InstallationID = installationID.String()
	}
	clientIdentity := requestcontext.ClientIdentityFrom(ctx)
	req.ClientApp = clientIdentity.ClientApp
	req.ClientBudget = requestcontext.ClientBudgetFrom(ctx)
	req.RolloutID = policyRolloutIDFromContext(ctx)
	req.CaptureMode = s.effectiveCaptureMode(ctx).String()
	req.TrainingAllowed = policyTrainingAllowedForRequest(ctx)
	req.DebugEnabled, _ = ctx.Value(requestcontext.PolicyDebugEnabledContextKey{}).(bool)
	req.RoutingIntent, _ = ctx.Value(requestcontext.PolicyRoutingIntentContextKey{}).(string)
	return req
}

func policyRolloutIDFromContext(ctx context.Context) string {
	if rolloutID, ok := ctx.Value(requestcontext.PolicyRolloutIDContextKey{}).(string); ok && rolloutID != "" {
		return rolloutID
	}
	return requestcontext.ClientIdentityFrom(ctx).RolloutID
}
