package proxy

import (
	"context"
	"net/http"
	"time"

	"weave-os/router/internal/auth"
	"weave-os/router/internal/billing"
	"weave-os/router/internal/credentials"
	"weave-os/router/internal/observability"
	"weave-os/router/internal/requestcontext"
	"weave-os/router/internal/router"
	"weave-os/router/internal/router/catalog"
	"weave-os/router/internal/router/turntype"
	"weave-os/router/internal/routingpolicy"
	"weave-os/router/internal/telemetry"
	"weave-os/router/internal/telemetry/turnrecord"
	"weave-os/router/internal/timing"
	"weave-os/router/internal/translate"
)

func addTimingAttrs(ctx context.Context, b *telemetry.AttrBuilder) {
	applyServingSpanAttrs(ctx, b)
	t := timing.TimingFrom(ctx)
	if t == nil {
		return
	}
	upstreamTotal := t.Ms(&t.UpstreamRequestNanos, &t.UpstreamEOFNanos)
	fullE2E := t.MsSince(&t.EntryNanos)

	var overhead int64
	if upstreamTotal > 0 {
		overhead = fullE2E - upstreamTotal
	}

	b.Int64("latency.full_e2e_ms", fullE2E).
		Int64("latency.preupstream_ms", t.Ms(&t.EntryNanos, &t.UpstreamRequestNanos)).
		Int64("latency.upstream_headers_ms", t.Ms(&t.UpstreamRequestNanos, &t.UpstreamHeadersNanos)).
		Int64("latency.upstream_first_byte_ms", t.Ms(&t.UpstreamRequestNanos, &t.UpstreamFirstByteNanos)).
		Int64("latency.upstream_total_ms", upstreamTotal).
		Int64("latency.postupstream_ms", t.MsSince(&t.UpstreamEOFNanos)).
		Int64("latency.router_overhead_ms", overhead)
}

func cacheCreation1hPtr(cacheCreation, oneHour int) *int32 {
	if cacheCreation <= 0 {
		return nil
	}
	v := int32(oneHour)
	return &v
}

func cacheTokenPtr(n int) *int32 {
	if n <= 0 {
		return nil
	}
	v := int32(n)
	return &v
}

func int32PtrIfKnown(v int32, known bool) *int32 {
	if !known {
		return nil
	}
	return &v
}

func boolPtrOrNil(v bool) *bool {
	if !v {
		return nil
	}
	return &v
}

func boolPtrTrue(v bool) *bool {
	return &v
}

func int64PtrIf(known bool, v int64) *int64 {
	if !known {
		return nil
	}
	return &v
}

func toolResultBytesPtr(inbound translate.LastUserMessageInfo, tt turntype.TurnType) *int32 {
	if tt != turntype.ToolResult || !inbound.HasToolResult {
		return nil
	}
	v := int32(inbound.ToolResultBytes)
	return &v
}

func stringPtrOrEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

const degenerateOutputThreshold = 10

func isDegenerateResponse(outputTokens, toolUseBlocks int, stopReason string, stopReasonDemoted bool) bool {
	return outputTokens < degenerateOutputThreshold &&
		toolUseBlocks == 0 &&
		stopReason == "end_turn" &&
		!stopReasonDemoted
}

func (s *Service) fireTelemetry(ctx context.Context, p turnrecord.InsertTelemetryParams) {
	if p.UpstreamStatusCode != http.StatusOK || !conversationContextTurn(turntype.TurnType(p.TurnType)) {
		p.ContextSnapshot = nil
	}
	if s.turnTelemetry.repo == nil {
		return
	}
	log := observability.Get().With("request_id", p.RequestID)
	observability.SafeGoContext(ctx, log, 5*time.Second, "fireTelemetry", func(ctx context.Context) {
		s.turnTelemetry.applyUserPromptGap(ctx, log, &p)
		if err := s.turnTelemetry.repo.InsertRequestTelemetry(ctx, p); err != nil {
			log.Warn("Telemetry insert failed", "err", err)
		}
		s.recordAgreementShadow(ctx, log, p)
	})
}

func (s *Service) emitBilling(ctx context.Context, requestID, externalID, requestedModel string, decision router.Decision, actPricing catalog.Pricing, routeRes routingpolicy.TurnRoute, in, out, cacheCreation, cacheRead int, usageMods catalog.UsageModifiers) subscriberSettlementState {
	if s.billing == nil || externalID == "" {
		return captureSubscriberSettlementState(ctx)
	}
	hasOverride := billing.HasOverrideFromContext(ctx)
	apiKeyID, _ := ctx.Value(requestcontext.APIKeyIDContextKey{}).(string)
	s.fireBilling(ctx, billing.DebitInferenceParams{
		OrganizationID:     externalID,
		RouterRequestID:    requestID,
		Model:              decision.Model,
		RequestedModel:     requestedModel,
		Provider:           decision.Provider,
		InputTokens:        in,
		OutputTokens:       out,
		CacheCreation:      cacheCreation,
		CacheRead:          cacheRead,
		Pricing:            actPricing,
		UsageModifiers:     usageMods,
		HasOverride:        hasOverride,
		SubscriptionServed: routeRes.UsageBypass || credentials.ServedOnSubscription(ctx),
		ByokServed:         credentials.ServedOnBYOK(ctx),
		APIKeyID:           apiKeyID,
		RouterUserID:       auth.UserIDFrom(ctx),
	})
	settlement := captureSubscriberSettlementState(ctx)

	if routeRes.Handover.Invoked && !routeRes.Handover.FallbackToFullHistory {
		s.billAuxiliaryInference(ctx, requestID, auxSuffixHandoverSummary, externalID, routeRes.Handover.SummaryUsage)
	}
	return settlement
}

func (s *Service) fireBilling(ctx context.Context, p billing.DebitInferenceParams) {
	if s.billing == nil {
		return
	}
	if session := auth.DelegatedSessionFrom(ctx); session != nil {
		p.DelegatedSessionID, p.DelegatedTaskID = session.SessionID, session.TaskID
	}
	if p.OrganizationID == "" {
		observability.FromContext(ctx).Debug("Billing debit skipped: no organization_id on request")
		return
	}
	dbCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	balance, err := s.billing.DebitForInference(dbCtx, p)
	if err == nil {
		observability.FromContext(ctx).Debug("Billing debit complete",
			"organization_id", p.OrganizationID,
			"router_request_id", p.RouterRequestID,
			"model", p.Model,
			"balance_usd_micros", balance,
			"override", p.HasOverride,
			"subscription_served", p.SubscriptionServed,
			"byok_served", p.ByokServed,
		)
		return
	}
	logBillingDebitFailure(ctx, p, err)
}

func logBillingDebitFailure(ctx context.Context, p billing.DebitInferenceParams, err error) {
	observability.FromContext(ctx).Error("router_billing_debit_failed",
		"err", err,
		"organization_id", p.OrganizationID,
		"router_request_id", p.RouterRequestID,
		"model", p.Model,
		"provider", p.Provider,
		"input_tokens", p.InputTokens,
		"output_tokens", p.OutputTokens,
		"cache_creation_tokens", p.CacheCreation,
		"cache_read_tokens", p.CacheRead,
		"has_override", p.HasOverride,
		"subscription_served", p.SubscriptionServed,
		"byok_served", p.ByokServed,
	)
}
