package main

import (
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"os"

	"weave-os/router/internal/config"
	"weave-os/router/internal/providers"
	"weave-os/router/internal/providers/anthropic"
	googleProvider "weave-os/router/internal/providers/google"
	openaiProvider "weave-os/router/internal/providers/openai"
	openaiCompatProvider "weave-os/router/internal/providers/openaicompat"
	"weave-os/router/internal/router/catalog"
	"weave-os/router/internal/server"
)

type deploymentProviderSetup struct {
	logger                       *slog.Logger
	discoveryHTTPClient          *http.Client
	deploymentMode               server.DeploymentMode
	byokOnly                     bool
	allowCodexCredits            bool
	providerMap                  map[string]providers.Client
	envKeyedProviders            map[string]struct{}
	anthropicClient              *anthropic.Client
	anthropicPassthroughEligible bool
	openaiPassthroughEligible    bool
}

func buildDeploymentProviders(logger *slog.Logger, discoveryHTTPClient *http.Client, deploymentMode server.DeploymentMode, byokOnly, allowCodexCredits bool) (map[string]providers.Client, map[string]struct{}, *anthropic.Client, bool, bool) {
	setup := deploymentProviderSetup{
		logger: logger, discoveryHTTPClient: discoveryHTTPClient, deploymentMode: deploymentMode,
		byokOnly: byokOnly, allowCodexCredits: allowCodexCredits,
		providerMap: make(map[string]providers.Client), envKeyedProviders: make(map[string]struct{}),
	}
	setup.registerAnthropic()
	setup.registerOpenAI()
	setup.registerOpenRouter()
	setup.registerCompatibleProviders()
	setup.registerAdditionalCompatibleProviders()
	setup.registerAnthropicAdapters()
	setup.registerGateways()
	setup.registerGoogle()
	return setup.providerMap, setup.envKeyedProviders, setup.anthropicClient, setup.anthropicPassthroughEligible, setup.openaiPassthroughEligible
}

func (setup *deploymentProviderSetup) registerAnthropic() {
	anthropicKey := ""
	if !setup.byokOnly {
		anthropicKey = config.GetOr("ANTHROPIC_API_KEY", "")
	}
	anthropicClient := anthropic.NewClient(anthropicKey, anthropic.DefaultBaseURL, anthropic.WithModelListHTTPClient(setup.discoveryHTTPClient))
	setup.anthropicClient = anthropicClient
	setup.providerMap[providers.ProviderAnthropic] = anthropicClient
	switch {
	case setup.byokOnly:
		setup.logger.Info("Anthropic provider enabled (BYOK only)", "base_url", anthropic.DefaultBaseURL)
	case anthropicKey != "":
		setup.envKeyedProviders[providers.ProviderAnthropic] = struct{}{}
		setup.logger.Info("Anthropic provider enabled (router key)", "base_url", anthropic.DefaultBaseURL)
	default:
		setup.anthropicPassthroughEligible = true
		setup.logger.Info("Anthropic provider enabled (client auth passthrough)", "base_url", anthropic.DefaultBaseURL)
	}
}

func (setup *deploymentProviderSetup) registerOpenAI() {
	{
		openaiBaseURL := config.GetOr("OPENAI_BASE_URL", openaiProvider.DefaultBaseURL)
		openaiKey := ""
		if !setup.byokOnly {
			openaiKey = config.GetOr("OPENAI_API_KEY", "")
		}
		openaiClient := openaiProvider.NewClientWithModelIDMap(
			openaiKey,
			openaiBaseURL,
			upstreamIDsForProvider(providers.ProviderOpenAI),
		)
		openaiClient.SetCodexExtraCreditsAllowed(setup.allowCodexCredits)
		setup.logger.Info("Codex subscription credit policy configured", "allow_extra_credits", setup.allowCodexCredits)
		if setup.deploymentMode == server.DeploymentModeSelfHosted {
			if codexBaseURL := config.GetOr("ROUTER_CODEX_BASE_URL", ""); codexBaseURL != "" {
				openaiClient.SetCodexBaseURL(codexBaseURL)
			}
		}
		setup.providerMap[providers.ProviderOpenAI] = openaiClient
		switch {
		case setup.byokOnly:
			setup.logger.Info("OpenAI provider enabled (BYOK only)", "base_url", openaiBaseURL)
		case openaiKey != "":
			setup.envKeyedProviders[providers.ProviderOpenAI] = struct{}{}
			setup.logger.Info("OpenAI provider enabled", "base_url", openaiBaseURL)
		default:
			setup.openaiPassthroughEligible = true
			setup.logger.Info("OpenAI provider enabled (client auth passthrough)", "base_url", openaiBaseURL)
		}
	}
}

func (setup *deploymentProviderSetup) registerOpenRouter() {
	{
		openRouterBaseURL := config.GetOr("OPENROUTER_BASE_URL", openaiCompatProvider.DefaultBaseURL)
		openRouterPlatformEnabled := setup.deploymentMode == server.DeploymentModeSelfHosted ||
			config.GetOr("ROUTER_OPENROUTER_PLATFORM_ENABLED", "false") == "true"
		openRouterKey := ""
		if !setup.byokOnly && openRouterPlatformEnabled {
			openRouterKey = config.GetOr("OPENROUTER_API_KEY", "")
		}
		openRouterModelIDMap, err := openRouterModelIDs(os.Getenv("ROUTER_MODEL_ID_MAP"))
		if err != nil {
			panic(fmt.Sprintf("ROUTER_MODEL_ID_MAP: %v", err))
		}
		setup.providerMap[providers.ProviderOpenRouter] = openaiCompatProvider.NewClientWithModelIDMap(
			openRouterKey,
			openRouterBaseURL,
			openRouterModelIDMap,
			openaiCompatProvider.WithModelListHTTPClient(setup.discoveryHTTPClient),
		)
		switch {
		case setup.byokOnly:
			setup.logger.Info("OpenRouter provider enabled (BYOK only)", "base_url", openRouterBaseURL)
		case openRouterKey != "":
			setup.envKeyedProviders[providers.ProviderOpenRouter] = struct{}{}
			setup.logger.Info("OpenRouter provider enabled", "base_url", openRouterBaseURL)
		case !openRouterPlatformEnabled:
			setup.logger.Info("OpenRouter provider registered (BYOK only — managed deploys don't use OpenRouter as a platform source; set ROUTER_OPENROUTER_PLATFORM_ENABLED=true to opt in)", "base_url", openRouterBaseURL)
		default:
			setup.logger.Info("OpenRouter provider registered (BYOK only — set OPENROUTER_API_KEY for deployment-level use)", "base_url", openRouterBaseURL)
		}
	}
}

func (setup *deploymentProviderSetup) registerCompatibleProviders() {
	{
		fireworksBaseURL := config.GetOr("FIREWORKS_BASE_URL", openaiCompatProvider.FireworksBaseURL)
		registerDeploymentKeyedProvider(setup.providerMap, setup.envKeyedProviders, setup.logger,
			providers.ProviderFireworks, "Fireworks", "FIREWORKS_API_KEY", fireworksBaseURL, setup.byokOnly,
			func(key, baseURL string) providers.Client {
				return openaiCompatProvider.NewClientWithModelIDMap(key, baseURL, upstreamIDsForProvider(providers.ProviderFireworks), openaiCompatProvider.WithModelListHTTPClient(setup.discoveryHTTPClient))
			})
	}

	{
		deepInfraBaseURL := config.GetOr("DEEPINFRA_BASE_URL", openaiCompatProvider.DeepInfraBaseURL)
		registerDeploymentKeyedProvider(setup.providerMap, setup.envKeyedProviders, setup.logger,
			providers.ProviderDeepInfra, "DeepInfra", "DEEPINFRA_API_KEY", deepInfraBaseURL, setup.byokOnly,
			func(key, baseURL string) providers.Client {
				return openaiCompatProvider.NewClientWithModelIDMap(key, baseURL, upstreamIDsForProvider(providers.ProviderDeepInfra), openaiCompatProvider.WithModelListHTTPClient(setup.discoveryHTTPClient))
			})
	}

	{
		makoraBaseURL := config.GetOr("MAKORA_BASE_URL", openaiCompatProvider.MakoraBaseURL)
		registerDeploymentKeyedProvider(setup.providerMap, setup.envKeyedProviders, setup.logger,
			providers.ProviderMakora, "Makora", "MAKORA_API_KEY", makoraBaseURL, setup.byokOnly,
			func(key, baseURL string) providers.Client {
				return openaiCompatProvider.NewClientWithModelIDMap(key, baseURL, upstreamIDsForProvider(providers.ProviderMakora), openaiCompatProvider.WithModelListHTTPClient(setup.discoveryHTTPClient))
			})
	}

	{
		togetherBaseURL := config.GetOr("TOGETHER_BASE_URL", openaiCompatProvider.TogetherBaseURL)
		registerDeploymentKeyedProvider(setup.providerMap, setup.envKeyedProviders, setup.logger,
			providers.ProviderTogether, "Together", "TOGETHER_API_KEY", togetherBaseURL, setup.byokOnly,
			func(key, baseURL string) providers.Client {
				return openaiCompatProvider.NewClientWithModelIDMap(key, baseURL, upstreamIDsForProvider(providers.ProviderTogether), openaiCompatProvider.WithModelListHTTPClient(setup.discoveryHTTPClient))
			})
	}
}

func (setup *deploymentProviderSetup) registerAdditionalCompatibleProviders() {
	{
		minimaxRegion := config.GetOr("MINIMAX_REGION", "global")
		minimaxBaseURL := config.GetOr("MINIMAX_BASE_URL", openaiCompatProvider.MiniMaxBaseURL(minimaxRegion))
		registerDeploymentKeyedProvider(setup.providerMap, setup.envKeyedProviders, setup.logger,
			providers.ProviderMiniMax, "MiniMax", "MINIMAX_API_KEY", minimaxBaseURL, setup.byokOnly,
			func(key, baseURL string) providers.Client {
				return openaiCompatProvider.NewClientWithModelIDMap(key, baseURL, upstreamIDsForProvider(providers.ProviderMiniMax), openaiCompatProvider.WithModelListHTTPClient(setup.discoveryHTTPClient))
			})
	}

	{
		xaiBaseURL := config.GetOr("XAI_BASE_URL", openaiCompatProvider.XAIBaseURL)
		registerDeploymentKeyedProvider(setup.providerMap, setup.envKeyedProviders, setup.logger,
			providers.ProviderXAI, "XAI", "XAI_API_KEY", xaiBaseURL, setup.byokOnly,
			func(key, baseURL string) providers.Client {
				return openaiCompatProvider.NewClient(key, baseURL, openaiCompatProvider.WithModelListHTTPClient(setup.discoveryHTTPClient))
			})
	}

	{
		metaBaseURL := config.GetOr("META_BASE_URL", openaiCompatProvider.MetaBaseURL)
		registerDeploymentKeyedProvider(setup.providerMap, setup.envKeyedProviders, setup.logger,
			providers.ProviderMeta, "Meta", "META_API_KEY", metaBaseURL, setup.byokOnly,
			func(key, baseURL string) providers.Client {
				return openaiCompatProvider.NewClient(key, baseURL, openaiCompatProvider.WithModelListHTTPClient(setup.discoveryHTTPClient))
			})
	}

	{
		waferBaseURL := config.GetOr("WAFER_BASE_URL", openaiCompatProvider.WaferBaseURL)
		registerDeploymentKeyedProvider(setup.providerMap, setup.envKeyedProviders, setup.logger,
			providers.ProviderWafer, "Wafer", "WAFER_API_KEY", waferBaseURL, setup.byokOnly,
			func(key, baseURL string) providers.Client {
				return openaiCompatProvider.NewClientWithModelIDMap(key, baseURL, upstreamIDsForProvider(providers.ProviderWafer), openaiCompatProvider.WithModelListHTTPClient(setup.discoveryHTTPClient)).
					WithProtectedHeaders(http.Header{"Wafer-ZDR": []string{"required"}})
			})
	}
}

func (setup *deploymentProviderSetup) registerAnthropicAdapters() {
	{
		waferAnthropicKey := ""
		if !setup.byokOnly {
			waferAnthropicKey = config.GetOr(providers.APIKeyEnvVar(providers.ProviderWaferAnthropic), "")
		}
		waferMessagesBaseURL := anthropic.WaferMessagesBaseURL
		setup.providerMap[providers.ProviderWaferAnthropic] = anthropic.NewClient(
			waferAnthropicKey, waferMessagesBaseURL,
			anthropic.WithAuthScheme(anthropic.AuthBearer),
			anthropic.WithModelListHTTPClient(setup.discoveryHTTPClient)).
			WithProtectedHeaders(http.Header{"Wafer-ZDR": []string{"required"}}).
			WithModelIDMap(upstreamIDsForProvider(providers.ProviderWaferAnthropic))
		if waferAnthropicKey != "" {
			setup.envKeyedProviders[providers.ProviderWaferAnthropic] = struct{}{}
			setup.logger.Info("Wafer Anthropic provider enabled", "base_url", waferMessagesBaseURL)
		} else {
			setup.logger.Info("Wafer Anthropic provider registered (BYOK only — set WAFER_API_KEY for deployment-level use)", "base_url", waferMessagesBaseURL)
		}
	}

	{
		bedrockRegion := config.GetOr("AWS_REGION", "us-east-1")
		bedrockBaseURL := config.GetOr("BEDROCK_BASE_URL", openaiCompatProvider.BedrockMantleBaseURL(bedrockRegion))
		registerDeploymentKeyedProvider(setup.providerMap, setup.envKeyedProviders, setup.logger,
			providers.ProviderBedrock, "Bedrock", "AWS_BEARER_TOKEN_BEDROCK", bedrockBaseURL, setup.byokOnly,
			func(key, baseURL string) providers.Client {
				return openaiCompatProvider.NewClientWithModelIDMap(key, baseURL, upstreamIDsForProvider(providers.ProviderBedrock), openaiCompatProvider.WithModelListHTTPClient(setup.discoveryHTTPClient))
			},
			"region", bedrockRegion)
	}
}

func (setup *deploymentProviderSetup) registerGateways() {
	{
		gatewayBaseURL := config.GetOr("ANTHROPIC_GATEWAY_BASE_URL", "")
		gatewayToken := ""
		if !setup.byokOnly && gatewayBaseURL != "" {
			gatewayToken = config.GetOr(providers.APIKeyEnvVar(providers.ProviderAnthropicGateway), "")
		}
		setup.providerMap[providers.ProviderAnthropicGateway] = anthropic.NewClient(
			gatewayToken, gatewayBaseURL,
			anthropic.WithAuthScheme(anthropic.AuthBearer),
			anthropic.WithModelListHTTPClient(setup.discoveryHTTPClient))
		if gatewayToken != "" {
			setup.envKeyedProviders[providers.ProviderAnthropicGateway] = struct{}{}
			setup.logger.Info("Anthropic gateway provider enabled", "base_url", gatewayBaseURL)
		} else {
			setup.logger.Info("Anthropic gateway provider registered (BYOK only — set ANTHROPIC_GATEWAY_TOKEN and ANTHROPIC_GATEWAY_BASE_URL for deployment-level use)")
		}
	}

	{
		gatewayBaseURL := config.GetOr("OPENAI_GATEWAY_BASE_URL", "")
		gatewayToken := ""
		if !setup.byokOnly && gatewayBaseURL != "" {
			gatewayToken = config.GetOr(providers.APIKeyEnvVar(providers.ProviderOpenAIGateway), "")
		}
		setup.providerMap[providers.ProviderOpenAIGateway] = openaiCompatProvider.NewGatewayClient(gatewayToken, gatewayBaseURL, openaiCompatProvider.WithModelListHTTPClient(setup.discoveryHTTPClient))
		if gatewayToken != "" {
			setup.envKeyedProviders[providers.ProviderOpenAIGateway] = struct{}{}
			setup.logger.Info("OpenAI gateway provider enabled", "base_url", gatewayBaseURL)
		} else {
			setup.logger.Info("OpenAI gateway provider registered (BYOK only — set OPENAI_GATEWAY_TOKEN and OPENAI_GATEWAY_BASE_URL for deployment-level use)")
		}
	}
}

func (setup *deploymentProviderSetup) registerGoogle() {
	{
		googleBaseURL := config.GetOr("GOOGLE_BASE_URL", googleProvider.NativeBaseURL)
		registerDeploymentKeyedProvider(setup.providerMap, setup.envKeyedProviders, setup.logger,
			providers.ProviderGoogle, "Google (Gemini) native", "GOOGLE_API_KEY", googleBaseURL, setup.byokOnly,
			func(key, baseURL string) providers.Client {
				return googleProvider.NewNativeClient(key, baseURL).WithCloudCodeBaseURL(config.GetOr("ANTIGRAVITY_CLOUD_CODE_URL", googleProvider.CloudCodeBaseURL))
			})
	}
}

func registerDeploymentKeyedProvider(
	providerMap map[string]providers.Client,
	envKeyedProviders map[string]struct{},
	logger *slog.Logger,
	name, displayName, keyEnvVar, baseURL string,
	byokOnly bool,
	newClient func(key, baseURL string) providers.Client,
	extraLogAttrs ...any,
) {
	key := ""
	if !byokOnly {
		key = config.GetOr(keyEnvVar, "")
	}
	providerMap[name] = newClient(key, baseURL)
	switch {
	case byokOnly:
		logger.Info(displayName+" provider enabled (BYOK only)", "base_url", baseURL)
	case key != "":
		envKeyedProviders[name] = struct{}{}
		logger.Info(displayName+" provider enabled", append([]any{"base_url", baseURL}, extraLogAttrs...)...)
	default:
		logger.Info(displayName+" provider registered (BYOK only — set "+keyEnvVar+" for deployment-level use)", "base_url", baseURL)
	}
}

func openRouterModelIDs(raw string) (map[string]string, error) {
	overrides, err := config.ParseModelIDMap(raw)
	if err != nil {
		return nil, err
	}
	ids := upstreamIDsForProvider(providers.ProviderOpenRouter)
	if ids == nil {
		return overrides, nil
	}
	maps.Copy(ids, overrides)
	return ids, nil
}

func upstreamIDsForProvider(provider string) map[string]string {
	out := make(map[string]string)
	for _, m := range catalog.Models {
		for _, b := range m.Providers {
			if b.Provider == provider && b.UpstreamID != "" {
				out[m.ID] = b.UpstreamID
			}
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}
