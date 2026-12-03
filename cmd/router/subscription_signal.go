package main

import (
	"math"
	"time"

	"weave-os/router/internal/credentials/usage"
	"weave-os/router/internal/subscriptions"
)

func subscriptionCandidateSignal(snapshot usage.Snapshot, now time.Time) subscriptions.CandidateSignal {
	if snapshot.OverageInUse {
		signal := subscriptions.CandidateSignal{Observed: true, Billable: true, UsedFraction: 1}
		if snapshot.UnifiedResetAt.After(now) {
			signal.ResetAt = snapshot.UnifiedResetAt
		}
		signal.ObservedAt = snapshot.ObservedAt
		return signal
	}

	signal := subscriptions.CandidateSignal{Exhausted: snapshot.ExhaustedAsOf(now), ObservedAt: snapshot.ObservedAt}
	for _, window := range []usage.Window{snapshot.Primary, snapshot.Secondary} {
		if math.IsNaN(window.UsedPercent) || math.IsInf(window.UsedPercent, 0) || window.UsedPercent < 0 || window.UsedPercent > 1 {
			return subscriptions.CandidateSignal{}
		}
		if window.WindowMinutes <= 0 && window.UsedPercent <= 0 {
			continue
		}
		resetAt := window.ResetAt
		if resetAt.IsZero() && window.WindowMinutes > 0 {
			observedAt := window.ObservedAt
			if observedAt.IsZero() {
				observedAt = snapshot.ObservedAt
			}
			resetAt = observedAt.Add(time.Duration(window.WindowMinutes) * time.Minute)
		}
		if !resetAt.IsZero() && !resetAt.After(now) {
			continue
		}
		if !signal.Observed || window.UsedPercent > signal.UsedFraction {
			signal.Observed = true
			signal.UsedFraction = window.UsedPercent
		}
		if resetAt.After(now) && (signal.ResetAt.IsZero() || resetAt.Before(signal.ResetAt)) {
			signal.ResetAt = resetAt
		}
	}
	return signal
}
