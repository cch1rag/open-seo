// Fork: your own AI provider, picked by AI_PROVIDER (docs/FORK_SYNC.md).
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModelV4 } from "@openrouter/ai-sdk-provider";
import { isHostedAuthMode } from "@/lib/auth-mode";
import { dropKeepaliveChunks } from "@/server/lib/keepaliveFilter";
import {
  getEnvValueSync,
  getOptionalEnvValue,
  getWorkersEnv,
  isEveryAppServerAuthMode,
} from "@/server/lib/runtime-env";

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

function readChatAgentEnv(env: object): Record<string, string | undefined> {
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

/**
 * Fork: the model from AI_PROVIDER, or null when it is unset and OpenRouter
 * applies. Every AI feature picks its model through getAgentModel or
 * getResearchModel, which ask here first. Throws, naming the missing value,
 * when AI_PROVIDER is set but incomplete.
 */
export async function getOwnModel(): Promise<LanguageModelV4 | null> {
  if (await isEveryAppServerAuthMode()) return null;
  if (!(await getOptionalEnvValue("AI_PROVIDER"))) return null;
  const env = (await getWorkersEnv()) ?? {};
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
function lazyAnthropicModel(apiKey: string, modelId: string): LanguageModelV4 {
  let model: Promise<LanguageModelV4> | undefined;
  const load = () =>
    (model ??= import("@ai-sdk/anthropic").then(({ createAnthropic }) =>
      createAnthropic({ apiKey })(modelId),
    ));
  return {
    specificationVersion: "v4",
    provider: "anthropic.messages",
    modelId,
    supportedUrls: {},
    doGenerate: async (options) => (await load()).doGenerate(options),
    doStream: async (options) => (await load()).doStream(options),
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
