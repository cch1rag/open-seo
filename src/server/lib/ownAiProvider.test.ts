import { generateText } from "ai";
import { describe, expect, it, vi } from "vitest";
import {
  getAgentModel,
  getResearchModel,
  requireOpenRouterCostUsd,
} from "./openrouter";
import {
  getChatAgentSetupStatus,
  resolveChatAgentConfiguration,
} from "./ownAiProvider";

const workersEnv = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("@/server/lib/runtime-env", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getWorkersEnv: async () => workersEnv.value,
  getOptionalEnvValue: async (name: string) => workersEnv.value[name],
  isHostedServerAuthMode: async () => workersEnv.value.AUTH_MODE === "hosted",
}));

async function modelFor(env: Record<string, unknown>) {
  workersEnv.value = env;
  return getResearchModel("low");
}

const completion = () =>
  Response.json({
    choices: [
      {
        message: { role: "assistant", content: "ok" },
        finish_reason: "stop",
      },
    ],
  });

describe("resolveChatAgentConfiguration", () => {
  it("builds a compatible model for a self-hosted deployment", async () => {
    const model = await modelFor({
      AUTH_MODE: "local_noauth",
      AI_PROVIDER: "openai-compatible",
      AI_API_KEY: "provider-key",
      AI_BASE_URL: "https://example.test/openai/v1",
      AI_MODEL: "deployment-name",
    });

    expect(model.specificationVersion).toBe("v4");
    expect(model.provider).toBe("openai-compatible.chat");
  });

  it("keeps OpenRouter as the default provider", () => {
    expect(
      resolveChatAgentConfiguration({ OPENROUTER_API_KEY: "router-key" }),
    ).toEqual({
      provider: "openrouter",
      apiKey: "router-key",
      modelId: undefined,
    });
  });

  it("accepts a complete compatible configuration in local_noauth mode", () => {
    expect(
      resolveChatAgentConfiguration({
        AUTH_MODE: "local_noauth",
        AI_PROVIDER: "openai-compatible",
        AI_API_KEY: "provider-key",
        AI_BASE_URL: "https://example.test/openai/v1",
        AI_MODEL: "deployment-name",
      }),
    ).toEqual({
      provider: "openai-compatible",
      apiKey: "provider-key",
      baseUrl: "https://example.test/openai/v1",
      modelId: "deployment-name",
    });
  });

  it.each(["AI_API_KEY", "AI_BASE_URL", "AI_MODEL"] as const)(
    "requires %s for compatible providers",
    (missingKey) => {
      const env = {
        AUTH_MODE: "local_noauth",
        AI_PROVIDER: "openai-compatible",
        AI_API_KEY: "provider-key",
        AI_BASE_URL: "https://example.test/openai/v1",
        AI_MODEL: "deployment-name",
      };
      delete env[missingKey];

      expect(() => resolveChatAgentConfiguration(env)).toThrow(missingKey);
    },
  );

  it("rejects an unknown provider", () => {
    expect(() =>
      resolveChatAgentConfiguration({
        AI_PROVIDER: "unknown-provider",
      }),
    ).toThrow("openai-compatible");
  });

  it("refuses own providers on hosted OpenSEO", () => {
    expect(() =>
      resolveChatAgentConfiguration({
        AUTH_MODE: "hosted",
        AI_PROVIDER: "openai-compatible",
        AI_API_KEY: "provider-key",
        AI_BASE_URL: "https://example.test/openai/v1",
        AI_MODEL: "deployment-name",
      }),
    ).toThrow("hosted");
  });

  it("allows own providers on a Cloudflare Access self-host", () => {
    expect(
      resolveChatAgentConfiguration({
        AUTH_MODE: "cloudflare_access",
        AI_PROVIDER: "anthropic",
        ANTHROPIC_API_KEY: "anthropic-key",
      }),
    ).toEqual({
      provider: "anthropic",
      apiKey: "anthropic-key",
      modelId: "claude-opus-5-5",
    });
  });

  it("uses ANTHROPIC_MODEL when set", () => {
    expect(
      resolveChatAgentConfiguration({
        AI_PROVIDER: "anthropic",
        ANTHROPIC_API_KEY: "anthropic-key",
        ANTHROPIC_MODEL: "claude-sonnet-5-5",
      }),
    ).toMatchObject({ modelId: "claude-sonnet-5-5" });
  });

  it("requires ANTHROPIC_API_KEY for anthropic", () => {
    expect(() =>
      resolveChatAgentConfiguration({ AI_PROVIDER: "anthropic" }),
    ).toThrow("ANTHROPIC_API_KEY");
  });

  it("points openai at the OpenAI API and needs its key and model", () => {
    expect(
      resolveChatAgentConfiguration({
        AI_PROVIDER: "openai",
        OPENAI_API_KEY: "openai-key",
        OPENAI_MODEL: "model-name",
      }),
    ).toEqual({
      provider: "openai",
      apiKey: "openai-key",
      baseUrl: "https://api.openai.com/v1",
      modelId: "model-name",
    });
    expect(() =>
      resolveChatAgentConfiguration({
        AI_PROVIDER: "openai",
        OPENAI_API_KEY: "openai-key",
      }),
    ).toThrow("OPENAI_MODEL");
  });

  it("loads the Anthropic provider on first use and calls its Messages API", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-opus-5-5",
        content: [{ type: "text", text: "ok" }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );
    const result = await generateText({
      model: await modelFor({
        AI_PROVIDER: "anthropic",
        ANTHROPIC_API_KEY: "anthropic-key",
      }),
      prompt: "hi",
    });
    expect(result.text).toBe("ok");
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://api.anthropic.com/v1/messages",
    );
  });

  it("sends compatible-provider calls through the AI_VPC_SERVICE binding", async () => {
    const vpcFetch = vi.fn(async () => completion());
    const globalFetch = vi.spyOn(globalThis, "fetch");
    const result = await generateText({
      model: await modelFor({
        AI_PROVIDER: "openai-compatible",
        AI_API_KEY: "provider-key",
        AI_BASE_URL: "http://omniroute/v1",
        AI_MODEL: "general-direct",
        AI_VPC_SERVICE: { fetch: vpcFetch },
      }),
      prompt: "hi",
    });
    expect(result.text).toBe("ok");
    expect(vpcFetch).toHaveBeenCalledWith(
      "http://omniroute/v1/chat/completions",
      expect.anything(),
    );
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("builds each own provider's model", async () => {
    expect(
      await modelFor({
        AI_PROVIDER: "anthropic",
        ANTHROPIC_API_KEY: "anthropic-key",
      }),
    ).toMatchObject({
      provider: "anthropic.messages",
      modelId: "claude-opus-5-5",
    });
    expect(
      await modelFor({
        AI_PROVIDER: "openai",
        OPENAI_API_KEY: "openai-key",
        OPENAI_MODEL: "model-name",
      }),
    ).toMatchObject({
      provider: "openai.chat",
      supportsStructuredOutputs: true,
    });
  });

  it("requires an OpenRouter API key for the default provider", () => {
    expect(() => resolveChatAgentConfiguration({})).toThrow(
      "OPENROUTER_API_KEY",
    );
  });
});

describe("getChatAgentSetupStatus", () => {
  it("reports a complete compatible provider in local_noauth mode", () => {
    expect(
      getChatAgentSetupStatus({
        AUTH_MODE: "local_noauth",
        AI_PROVIDER: "openai-compatible",
        AI_API_KEY: "provider-key",
        AI_BASE_URL: "https://example.test/openai/v1",
        AI_MODEL: "deployment-name",
      }),
    ).toEqual({
      enabled: true,
      provider: "openai-compatible",
      errorMessage: null,
    });
  });

  it("reports the missing compatible provider value without exposing configuration", () => {
    const status = getChatAgentSetupStatus({
      AUTH_MODE: "local_noauth",
      AI_PROVIDER: "openai-compatible",
      AI_API_KEY: "provider-key",
      AI_BASE_URL: "https://example.test/openai/v1",
    });

    expect(status).toMatchObject({
      enabled: false,
      provider: "openai-compatible",
    });
    expect(status.errorMessage).toContain("AI_MODEL");
  });

  it("retains the default OpenRouter provider when its key is missing", () => {
    const status = getChatAgentSetupStatus({});

    expect(status).toMatchObject({
      enabled: false,
      provider: "openrouter",
    });
    expect(status.errorMessage).toContain("OPENROUTER_API_KEY");
  });

  it("does not identify an unsupported provider", () => {
    const status = getChatAgentSetupStatus({ AI_PROVIDER: "unknown-provider" });

    expect(status).toMatchObject({
      enabled: false,
      provider: null,
    });
    expect(status.errorMessage).toContain("Unsupported AI_PROVIDER");
  });
});

describe("model choice", () => {
  const own = {
    AUTH_MODE: "password",
    AI_PROVIDER: "openai-compatible",
    AI_API_KEY: "provider-key",
    AI_BASE_URL: "https://example.test/openai/v1",
    AI_MODEL: "deployment-name",
  };

  // The AI visibility setup screen asks for a key when getAgentModel is null.
  it("counts AI_PROVIDER as configured without an OpenRouter key", async () => {
    workersEnv.value = own;
    expect((await getAgentModel())?.modelId).toBe("deployment-name");
    await expect(requireOpenRouterCostUsd({})).resolves.toBe(0);
  });

  it("prefers AI_PROVIDER over an OpenRouter key", async () => {
    workersEnv.value = { ...own, OPENROUTER_API_KEY: "router-key" };
    expect((await getAgentModel())?.modelId).toBe("deployment-name");
    expect((await getResearchModel("low")).modelId).toBe("deployment-name");
  });

  it("falls back to OpenRouter, and to nothing without a key", async () => {
    workersEnv.value = { OPENROUTER_API_KEY: "router-key" };
    expect((await getAgentModel())?.provider).toContain("openrouter");
    workersEnv.value = {};
    expect(await getAgentModel()).toBeNull();
  });
});
