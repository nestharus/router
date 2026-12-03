package main

import (
	"context"
	"encoding/base64"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"weave-os/router/internal/anthropicfederation"
	"weave-os/router/internal/auth"
	"weave-os/router/internal/config"
	"weave-os/router/internal/entra"
	"weave-os/router/internal/server"
	"weave-os/router/internal/wif"
)

func buildEntraTokenSource(logger *slog.Logger) auth.EntraTokenSource {
	logger.Debug("Microsoft Entra client credentials token source initialized")
	entraClient := &http.Client{
		Timeout: 10 * time.Second,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	return entra.NewClientCredentialsSource(entraClient, time.Now)
}

func buildWIFTokenSource(logger *slog.Logger) auth.WIFTokenSource {
	provider := strings.ToUpper(strings.TrimSpace(config.GetOr("ROUTER_WIF_PROVIDER", "")))
	audience := config.GetOr("ROUTER_WIF_AUDIENCE", auth.WIFAudience)
	switch provider {
	case "":
		return nil
	case auth.WIFProviderGCP:
		logger.Info("Workload identity federation enabled", "provider", provider, "audience", audience)
		return wif.NewGoogleTokenSource(audience)
	case auth.WIFProviderOIDC:
		path := config.GetOr("ROUTER_WIF_OIDC_TOKEN_FILE", "")
		if path == "" {
			err := fmt.Errorf("ROUTER_WIF_PROVIDER=%s requires ROUTER_WIF_OIDC_TOKEN_FILE", provider)
			logger.Error("Refusing to boot with incomplete workload identity configuration", "err", err)
			panic(err)
		}
		logger.Info("Workload identity federation enabled", "provider", provider, "token_file", path)
		return wif.NewFileTokenSource(path)
	default:
		err := fmt.Errorf("invalid ROUTER_WIF_PROVIDER %q (expected %q or %q)", provider, auth.WIFProviderGCP, auth.WIFProviderOIDC)
		logger.Error("Refusing to boot with invalid workload identity provider", "err", err)
		panic(err)
	}
}

func buildAnthropicFederationTokenSource(deploymentMode server.DeploymentMode) auth.AnthropicFederationTokenSource {
	tokenFile := config.GetOr("ANTHROPIC_IDENTITY_TOKEN_FILE", "")
	identityToken := wif.GoogleIdentityToken
	if tokenFile != "" {
		identityToken = func(ctx context.Context, _ string) (string, error) {
			return wif.ReadAnthropicIdentityToken(ctx, tokenFile)
		}
	}
	client := &http.Client{Timeout: 15 * time.Second}
	source := anthropicfederation.NewSource(client, identityToken, time.Now)
	if deploymentMode != server.DeploymentModeManaged {
		return source
	}
	bindingsJSON, err := base64.StdEncoding.DecodeString(config.GetOr("ROUTER_ANTHROPIC_FEDERATION_BINDINGS_B64", "e30="))
	if err != nil {
		panic("invalid base64 managed Anthropic federation bindings")
	}
	bindings, err := anthropicfederation.ParseInstallationBindings(string(bindingsJSON))
	if err != nil {
		panic(fmt.Errorf("invalid managed Anthropic federation configuration: %w", err))
	}
	return source.RequireInstallationBindings(bindings)
}
