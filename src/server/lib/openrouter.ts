import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { isHostedAuthMode } from "@/lib/auth-mode";
import { dropKeepaliveChunks } from "@/server/lib/keepaliveFilter";
import { ConfigurationError, createGatewayFetch } from "@every-app/sdk/server";
import {
  createOpenRouter,
  type LanguageModelV3,
} from "@openrouter/ai-sdk-provider";
import { z } from "zod";
import { gatewayCallFor } from "@/server/lib/gateway-attribution";
import {
  getEnvValueSync,
  getOptionalEnvValue,
  isEveryAppServerAuthMode,
  getWorkersEnv,
  isHostedServerAuthMode,
} from "@/server/lib/runtime-env";

// The gateway holds the key. Its binding handles this URL without resolving
// the placeholder host.
const GATEWAY_BASE_URL =
  "https://every-app-gateway.invalid/api/ai/openrouter/api/v1";

export async function getOpenRouterProvider() {
  if (await isEveryAppServerAuthMode()) {
    try {
      return createOpenRouter({
        apiKey: "gateway-managed",
        baseURL: GATEWAY_BASE_URL,
        fetch: createGatewayFetch({
          env: (await getWorkersEnv()) ?? {},
          for: gatewayCallFor(),
        }),
      });
    } catch (error) {
      // A missing binding is a setup issue. Attribution errors must surface.
      if (error instanceof ConfigurationError) return null;
      throw error;
    }
  }
  const apiKey = await getOptionalEnvValue("OPENROUTER_API_KEY");
  if (!apiKey) return null;
  return createOpenRouter({
    apiKey,
    baseURL: await getOptionalEnvValue("OPENROUTER_BASE_URL"),
  });
}

export async function getResearchModel(
  reasoningEffort: "high" | "low",
): Promise<LanguageModelV3> {
  const openrouter = await getOpenRouterProvider();
  if (!openrouter) {
    throw new Error(
      "Missing required environment variable: OPENROUTER_API_KEY",
    );
  }
  const model =
    (await getOptionalEnvValue("OPENROUTER_MODEL")) ?? "openai/gpt-5.6-luna";
  // Include usage so hosted billing can settle the actual cost of each response.
  return openrouter(model, {
    usage: { include: true },
    extraBody: { reasoning: { effort: reasoningEffort } },
  });
}

const openRouterUsageSchema = z.object({
  openrouter: z.object({ usage: z.object({ cost: z.number() }) }),
});

/**
 * The cost hosted billing settles, so hosted fails closed when it is missing.
 * Off hosted nothing is billed, and a self-host's own OPENROUTER_BASE_URL
 * provider may report no cost at all.
 */
export async function requireOpenRouterCostUsd(
  providerMetadata: unknown,
): Promise<number> {
  const parsed = openRouterUsageSchema.safeParse(providerMetadata);
  if (parsed.success) return parsed.data.openrouter.usage.cost;
  if (await isHostedServerAuthMode()) throw parsed.error;
  return 0;
}

export type ChatAgentConfiguration =
  | { provider: "openrouter"; apiKey: string; modelId?: string }
  | {
      provider: "openai-compatible" | "openai";
      apiKey: string;
      baseUrl: string;
      modelId: string;
    }
  | { provider: "anthropic"; apiKey: string; modelId: string };

export type ChatAgentSetupStatus = {
  enabled: boolean;
  provider: ChatAgentConfiguration["provider"] | null;
  errorMessage: string | null;
};

const OWN_PROVIDERS = ["anthropic", "openai", "openai-compatible"] as const;
const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";
const OPENAI_BASE_URL = "https://api.openai.com/v1";

// Every env value the provider choice reads, so callers can pass a snapshot.
const CHAT_AGENT_ENV_NAMES = [
  "AUTH_MODE",
  "OPENROUTER_API_KEY",
  "OPENROUTER_MODEL",
  "AI_PROVIDER",
  "AI_API_KEY",
  "AI_BASE_URL",
  "AI_MODEL",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_MODEL",
  "OPENAI_API_KEY",
  "OPENAI_MODEL",
] as const;

export function readChatAgentEnv(
  env: object,
): Record<string, string | undefined> {
  return Object.fromEntries(
    CHAT_AGENT_ENV_NAMES.map((name) => [name, getEnvValueSync(env, name)]),
  );
}

export function resolveChatAgentConfiguration(
  env: Record<string, string | undefined>,
): ChatAgentConfiguration {
  const provider = env.AI_PROVIDER;

  if (!provider) {
    const apiKey = getRequiredConfigurationValue(env, "OPENROUTER_API_KEY");
    return {
      provider: "openrouter",
      apiKey,
      modelId: env.OPENROUTER_MODEL,
    };
  }

  if (!isOwnProvider(provider)) {
    throw new Error(
      `Unsupported AI_PROVIDER. Accepted providers: ${OWN_PROVIDERS.join(", ")}.`,
    );
  }

  // Hosted OpenSEO meters AI spend through OpenRouter's cost reporting.
  if (isHostedAuthMode(env.AUTH_MODE)) {
    throw new Error(
      "AI_PROVIDER is not supported on hosted OpenSEO, which uses OpenRouter.",
    );
  }

  if (provider === "anthropic") {
    return {
      provider,
      apiKey: getRequiredConfigurationValue(env, "ANTHROPIC_API_KEY"),
      modelId: env.ANTHROPIC_MODEL || DEFAULT_ANTHROPIC_MODEL,
    };
  }

  if (provider === "openai") {
    return {
      provider,
      apiKey: getRequiredConfigurationValue(env, "OPENAI_API_KEY"),
      baseUrl: OPENAI_BASE_URL,
      modelId: getRequiredConfigurationValue(env, "OPENAI_MODEL"),
    };
  }

  return {
    provider,
    apiKey: getRequiredConfigurationValue(env, "AI_API_KEY"),
    baseUrl: getRequiredConfigurationValue(env, "AI_BASE_URL"),
    modelId: getRequiredConfigurationValue(env, "AI_MODEL"),
  };
}

function isOwnProvider(value: string): value is (typeof OWN_PROVIDERS)[number] {
  return (OWN_PROVIDERS as readonly string[]).includes(value);
}

export function getChatAgentSetupStatus(
  env: Record<string, string | undefined>,
): ChatAgentSetupStatus {
  try {
    const configuration = resolveChatAgentConfiguration(env);
    return {
      enabled: true,
      provider: configuration.provider,
      errorMessage: null,
    };
  } catch (error) {
    const provider = env.AI_PROVIDER;
    return {
      enabled: false,
      provider: !provider
        ? "openrouter"
        : isOwnProvider(provider)
          ? provider
          : null,
      errorMessage:
        error instanceof Error
          ? error.message
          : "AI provider configuration is invalid.",
    };
  }
}

function getOwnResearchModel(env: object): LanguageModelV3 {
  if (!getEnvValueSync(env, "AI_PROVIDER")) {
    throw new Error("AI_PROVIDER is required for a custom research model.");
  }
  const configuration = resolveChatAgentConfiguration(readChatAgentEnv(env));
  if (configuration.provider === "openrouter") {
    throw new Error("Unreachable: AI_PROVIDER resolved to OpenRouter.");
  }
  if (configuration.provider === "anthropic") {
    return lazyAnthropicModel(configuration.apiKey, configuration.modelId);
  }
  return createOpenAICompatible({
    name: configuration.provider,
    apiKey: configuration.apiKey,
    baseURL: configuration.baseUrl,
    fetch: dropKeepaliveChunks(
      vpcServiceFetch(env) ?? ((input, init) => fetch(input, init)),
    ),
    // Without this the JSON schema is never sent, so research and prompt
    // suggestions get free-form JSON that fails their schema.
    supportsStructuredOutputs: true,
  })(configuration.modelId);
}

/**
 * Requests through the AI_VPC_SERVICE binding when the deploy set one: a
 * Workers VPC service reaching a provider on a private network (a local
 * omniroute behind Cloudflare Tunnel), so it needs no public address. The
 * service fixes host and port; the URL only supplies the path and Host header.
 */
function vpcServiceFetch(env: object): typeof fetch | undefined {
  const binding: unknown = Reflect.get(env, "AI_VPC_SERVICE");
  if (!isFetcher(binding)) return undefined;
  return (input, init) => binding.fetch(input, init);
}

function isFetcher(value: unknown): value is { fetch: typeof fetch } {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, "fetch") === "function"
  );
}

/**
 * The Anthropic model, with @ai-sdk/anthropic imported on the first call: the
 * lean-worker-bundle build keeps that package out of the eager startup graph
 * (vite-plugin-lean-worker-bundle.ts).
 */
function lazyAnthropicModel(apiKey: string, modelId: string): LanguageModelV3 {
  let model: Promise<LanguageModelV3> | undefined;
  const load = () =>
    (model ??= import("@ai-sdk/anthropic").then(({ createAnthropic }) =>
      createAnthropic({ apiKey })(modelId),
    ));
  return {
    specificationVersion: "v3",
    provider: "anthropic.messages",
    modelId,
    supportedUrls: {},
    doGenerate: async (options) => (await load()).doGenerate(options),
    doStream: async (options) => (await load()).doStream(options),
  };
}

/**
 * A one-off server-side model call (website research, prompt research and
 * suggestions): the configured provider, plus how to read each step's USD
 * cost. AI_PROVIDER is refused on hosted OpenSEO, so nothing it runs is billed.
 */
export type ServerChatAgent = {
  model: LanguageModelV3;
  stepCostUsd: (providerMetadata: unknown) => number | Promise<number>;
};

export async function requireServerChatAgent(
  reasoningEffort: "high" | "low",
): Promise<ServerChatAgent> {
  const env = (await getWorkersEnv()) ?? {};
  if (getEnvValueSync(env, "AI_PROVIDER")) {
    return {
      model: getOwnResearchModel(env),
      stepCostUsd: () => 0,
    };
  }
  return {
    model: await getResearchModel(reasoningEffort),
    stepCostUsd: requireOpenRouterCostUsd,
  };
}

function getRequiredConfigurationValue(
  env: Record<string, string | undefined>,
  name: string,
): string {
  const value = env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}
