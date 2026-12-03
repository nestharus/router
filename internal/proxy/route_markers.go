package proxy

import (
	"context"
	"fmt"
	"net/http"
	"strings"

	"weave-os/router/internal/router"
	"weave-os/router/internal/router/candidates"
	"weave-os/router/internal/router/continuity"
	"weave-os/router/internal/router/planner"
	"weave-os/router/internal/router/turntype"
	"weave-os/router/internal/routingpolicy"
)

const routingMarkerHeader = "X-Weave-Routing-Marker"
const routingMarkerPrefix = "✦ **Weave Router** → "
const maxSidecarDisplayMarkerRunes = 512

func suppressMarkerIfRequested(ctx context.Context, h http.Header, marker string) string {
	if hideTerminalSurfacesForRequest(ctx) {
		return ""
	}
	switch strings.ToLower(strings.TrimSpace(h.Get(routingMarkerHeader))) {
	case "off", "false", "0", "none":
		return ""
	}
	return marker
}

func machineReadTurn(res routingpolicy.TurnRoute) bool {
	return res.SuggestionMode || res.CallerModelPassthrough || isUnpinnedScoredTurn(res.TurnType) ||
		res.TurnType == turntype.Probe || res.TurnType == turntype.Compaction
}

func muteSlowStartFor(ctx context.Context, res routingpolicy.TurnRoute) {
	if machineReadTurn(res) || res.HardPinned || res.TurnType == turntype.SubAgentDispatch {
		attemptTraceFromContext(ctx).MuteSlowStart()
	}
}

func announcementTurnFor(res routingpolicy.TurnRoute, replayedModel string) routingpolicy.TurnRoute {
	if res.PriorServedModel == "" {
		res.PriorServedModel = replayedModel
	}
	return res
}

func routingMarkerFor(res routingpolicy.TurnRoute) string {
	decision := res.Decision
	if decision.Model == "" {
		return ""
	}
	if machineReadTurn(res) {
		return ""
	}
	if res.ForcedPinDropped {
		parts := []string{"✦ **Weave Router** → " + decision.Model, markerReasonForcedPinDropped}
		if res.ForcedPinModel != "" {
			parts = []string{
				"✦ **Weave Router** → " + decision.Model,
				fmt.Sprintf("%s (%s)", markerReasonForcedPinDropped, res.ForcedPinModel),
			}
		}
		return strings.Join(parts, " · ") + "\n\n"
	}
	if res.HardPinned {
		return ""
	}
	if res.EscalationShadowMarked {
		return routingMarkerPrefix + decision.Model + " · " + markerReasonShadowEscalation + "\n\n"
	}
	if candidates.BaseModelOf(res.PriorServedModel) == res.Decision.Model {
		return ""
	}
	if decision.Metadata != nil {
		if marker := sanitizeSidecarDisplayMarker(decision.Metadata.DisplayMarker); marker != "" {
			return marker + "\n\n"
		}
	}
	parts := []string{"✦ **Weave Router** → " + decision.Model}
	if reason := routingReasonShort(res); reason != "" {
		parts = append(parts, reason)
	}
	return strings.Join(parts, " · ") + "\n\n"
}

type modelSelectionComplexity string

const (
	selectionComplexityFast     modelSelectionComplexity = "fast"
	selectionComplexityExplore  modelSelectionComplexity = "explore"
	selectionComplexityBalanced modelSelectionComplexity = "balanced"
	selectionComplexityLow      modelSelectionComplexity = "low"
	selectionComplexityMid      modelSelectionComplexity = "mid"
	selectionComplexityMedium   modelSelectionComplexity = "medium"
	selectionComplexityHigh     modelSelectionComplexity = "high"
	selectionComplexityMaximum  modelSelectionComplexity = "maximum"
)

func modelSelectionReason(ports continuity.StrategyPorts, res routingpolicy.TurnRoute, failoverReason string) string {
	if res.Decision.Metadata != nil {
		for _, label := range []string{ports.Facts.ClassifierTelemetryOf(res.Decision.Metadata).PredictedLabel, ports.Facts.ClassifierTelemetryOf(res.Decision.Metadata).PolicyGroup} {
			classification := modelSelectionComplexity(strings.ToLower(strings.TrimSpace(label)))
			switch classification {
			case selectionComplexityMid:
				return "request classified as medium difficulty"
			case selectionComplexityLow, selectionComplexityMedium, selectionComplexityHigh, selectionComplexityMaximum:
				return "request classified as " + string(classification) + " difficulty"
			case selectionComplexityFast, selectionComplexityExplore, selectionComplexityBalanced:
				return "request classified as " + string(classification)
			}
		}
	}
	if failoverReason != "" {
		return failoverReason
	}
	if reason := routingReasonShort(res); reason != "" {
		return reason
	}
	return "model selected for this turn"
}

func sanitizeSidecarDisplayMarker(raw string) string {
	raw = strings.ReplaceAll(raw, "\r\n", "\n")
	raw = strings.ReplaceAll(raw, "\r", "\n")
	raw = strings.TrimSpace(raw)
	if raw == "" || !strings.HasPrefix(raw, routingMarkerPrefix) {
		return ""
	}
	lines := strings.Split(raw, "\n")
	kept := make([]string, 0, 3)
	for i, line := range lines {
		if i >= 3 {
			break
		}
		line = strings.TrimSpace(line)
		if line == "" {
			break
		}
		if i > 0 && !strings.HasPrefix(line, "↳ ") {
			break
		}
		kept = append(kept, line)
	}
	if len(kept) == 0 {
		return ""
	}
	out := strings.Join(kept, "\n")
	runes := []rune(out)
	if len(runes) > maxSidecarDisplayMarkerRunes {
		out = string(runes[:maxSidecarDisplayMarkerRunes])
	}
	return out
}

const (
	markerReasonShadowEscalation    = "escalation marked — shadow mode; no action taken"
	markerReasonUserForced          = "pinned by force-model"
	markerReasonSwitched            = "switched for positive EV after cache eviction"
	markerReasonStayed              = "stayed on your last pick"
	markerReasonTierUpgrade         = "upgraded to a stronger tier"
	markerReasonBestPick            = "best pick for this turn"
	markerReasonBaseline            = "fell back to baseline after provider outage"
	markerReasonSibling             = "switched after the picked model was unavailable"
	markerReasonSubscriptionCovered = "switched to a subscription-covered model"
	markerReasonCyberRefusal        = "switched after the picked model declined the request"
	markerReasonForcedPinDropped    = "your force-model pin could not be served this turn"
)

func baselineRoutingMarkerFor(res routingpolicy.TurnRoute, baselineModel string) string {
	if res.SuggestionMode || isUnpinnedScoredTurn(res.TurnType) || res.TurnType == turntype.Probe || baselineModel == "" {
		return ""
	}
	if candidates.BaseModelOf(res.PriorServedModel) == baselineModel {
		return ""
	}
	return "✦ **Weave Router** → " + baselineModel + " · " + markerReasonBaseline + "\n\n"
}

func siblingMarkerReason(ctx context.Context, failedModel string) string {
	if failedModel == "" {
		return markerReasonSibling
	}
	cause := "was unavailable"
	if failed, ok := lastFailureOn(attemptTraceFromContext(ctx), failedModel); ok {
		cause = failureWordingFor(failed).badge
	}
	return "switched after " + failedModel + " " + cause
}

func siblingMarkerFor(ports continuity.StrategyPorts, ctx context.Context, h http.Header, res routingpolicy.TurnRoute, failedModel, siblingModel string) string {
	return switchMarkerFor(ports, ctx, h, res, siblingMarkerReason(ctx, failedModel), siblingModel)
}

func switchMarkerFor(ports continuity.StrategyPorts, ctx context.Context, h http.Header, res routingpolicy.TurnRoute, reason, siblingModel string) string {
	return suppressMarkerIfRequested(ctx, h, modelSelectionMarkerForRequest(ports, ctx, res, siblingRoutingMarkerFor(res, reason, siblingModel), siblingModel, reason))
}

func siblingRoutingMarkerFor(res routingpolicy.TurnRoute, reason, siblingModel string) string {
	if res.SuggestionMode || isUnpinnedScoredTurn(res.TurnType) || res.TurnType == turntype.Probe || siblingModel == "" || candidates.BaseModelOf(res.PriorServedModel) == siblingModel {
		return ""
	}
	return "✦ **Weave Router** → " + siblingModel + " · " + reason + "\n\n"
}

func subscriptionTargetMarker(ports continuity.StrategyPorts, ctx context.Context, h http.Header, res routingpolicy.TurnRoute, picked, target router.Decision, pickedMarker string) string {
	if target.Model == picked.Model {
		return pickedMarker
	}
	if _, ok := lastFailureOn(attemptTraceFromContext(ctx), picked.Model); !ok {
		return switchMarkerFor(ports, ctx, h, res, markerReasonSubscriptionCovered, target.Model)
	}
	return siblingMarkerFor(ports, ctx, h, res, picked.Model, target.Model)
}

func cyberRefusalRoutingMarkerFor(res routingpolicy.TurnRoute, fallbackModel string) string {
	if res.SuggestionMode || isUnpinnedScoredTurn(res.TurnType) || res.TurnType == turntype.Probe || fallbackModel == "" || candidates.BaseModelOf(res.PriorServedModel) == fallbackModel {
		return ""
	}
	return "✦ **Weave Router** → " + fallbackModel + " · " + markerReasonCyberRefusal + "\n\n"
}

func routingReasonShort(res routingpolicy.TurnRoute) string {
	if res.PlannerDecision.Evaluated() {
		return humanReasonFromPlanner(res.PlannerDecision.Reason)
	}
	if res.UserForced {
		return markerReasonUserForced
	}
	return markerReasonBestPick
}

func humanReasonFromPlanner(code string) string {
	switch code {
	case planner.ReasonEVPositive:
		return markerReasonSwitched
	case planner.ReasonEVNegative, planner.ReasonNoPriorUsage:
		return markerReasonStayed
	case planner.ReasonTierUpgrade:
		return markerReasonTierUpgrade
	case planner.ReasonNoPin, planner.ReasonSameModel:
		return markerReasonBestPick
	default:
		return ""
	}
}
