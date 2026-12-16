import type { ResolvedModelProfile } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAttachmentCapabilityResolver,
  resolveAttachmentCapabilities,
} from "../src/attachment-capabilities.js";
import { sendsCacheBreakpoints } from "../src/cache-breakpoints.js";
import type { EngineConfig } from "../src/host-ports.js";
import { cacheBreakpointKey, LLM } from "../src/llm.js";
import {
  parseOpenRouterModelMetadataSnapshot,
  resolveOpenRouterModelMetadata,
  type OpenRouterModelMetadataCache,
  type OpenRouterModelMetadataSnapshot,
} from "../src/openrouter-model-metadata.js";
import { llmTestPorts } from "./helpers/base-agent-config.js";
import { testModelProfiles } from "./helpers/model-profiles.js";
import { openRouterTestConfig, stubOpenRouter } from "./helpers/openrouter-wire.js";

const MODEL = "vendor/free-coach-model";
const DAY = 86_400_000;
const NOW = 2_000_000_000_000;

afterEach(() => {
  vi.unstubAllGlobals();
});

function freeCoachConfig(model = MODEL): EngineConfig {
  const openRouter = openRouterTestConfig(model, ["vendor/second-model"]);
  return {
    ...openRouter,
    llm: { ...openRouter.llm, provider: "enduragent-free" },
    models: testModelProfiles({ provider: "enduragent-free", chat: model }),
  };
}

function freeCoachProfile(model = MODEL): ResolvedModelProfile {
  return {
    kind: "custom",
    catalogRevision: 1,
    provider: "enduragent-free",
    model,
    contextWindowTokens: 128_000,
    imageInput: "unknown",
    pricing: { kind: "unknown" },
  };
}

function metadata(inputModalities: readonly string[]): OpenRouterModelMetadataSnapshot {
  return { modelId: MODEL, inputModalities, fetchedAtMs: NOW - 1_000 };
}

describe("Free Coach takes", () => {
  it("the reply cost that OpenRouter reports", async () => {
    stubOpenRouter(MODEL, {
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
      cost: 0.0004,
    });
    const llm = new LLM(freeCoachConfig(), llmTestPorts());
    const result = await llm.generate({ prompt: "How should I ride today?", caller: "chat" });
    expect(result.providerReportedCostUsd).toBe(0.0004);
  });

  it("cache breakpoints for the qwen/ and anthropic/ families only", () => {
    expect(sendsCacheBreakpoints("enduragent-free", "qwen/qwen-next")).toBe(true);
    expect(sendsCacheBreakpoints("enduragent-free", "anthropic/claude-next")).toBe(true);
    expect(sendsCacheBreakpoints("enduragent-free", "deepseek/deepseek-next")).toBe(false);
    expect(cacheBreakpointKey("enduragent-free", "qwen/qwen-next")).toBe("openrouter");
  });

  it("image input only when the OpenRouter model data lists image", () => {
    const active = { profile: freeCoachProfile(), transport: "ai-sdk" as const };
    const read = (snapshot?: OpenRouterModelMetadataSnapshot) =>
      resolveAttachmentCapabilities({
        active,
        nowMs: NOW,
        metadataMaxAgeMs: DAY,
        ...(snapshot === undefined ? {} : { openRouterMetadata: snapshot }),
      }).images;
    expect(read(metadata(["image", "text"]))).toMatchObject({
      enabled: true,
      source: "provider_metadata",
    });
    expect(read(metadata(["text"]))).toMatchObject({
      enabled: false,
      reason: "model_incompatible",
    });
    expect(read()).toMatchObject({ enabled: false, reason: "unknown_model" });
  });

  it("the OpenRouter model data, read with the Free Coach key", async () => {
    const requests: { url: string; authorization: string | null }[] = [];
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: String(url),
        authorization: new Headers(init?.headers).get("authorization"),
      });
      return new Response(
        JSON.stringify({
          data: { id: MODEL, architecture: { input_modalities: ["text", "image"] } },
        }),
        { status: 200 },
      );
    });
    const cache: OpenRouterModelMetadataCache = {
      read: async () => undefined,
      write: async () => {},
    };
    const resolver = createAttachmentCapabilityResolver({
      openRouterCache: cache,
      metadataMaxAgeMs: DAY,
      now: () => NOW,
      fetch,
      openRouterBaseUrl: "https://openrouter.test/api/v1",
    });
    const result = await resolver.resolve({
      profile: freeCoachProfile(),
      transport: "ai-sdk",
      apiKey: "synthetic-free-coach-key",
    });
    expect(result.images).toMatchObject({ enabled: true, source: "provider_metadata" });
    expect(requests).toEqual([
      {
        url: `https://openrouter.test/api/v1/model/${MODEL}`,
        authorization: "Bearer synthetic-free-coach-key",
      },
    ]);
  });
});

describe("the OpenRouter model data", () => {
  it("keeps the prompt and reply prices, and old cache entries without prices still parse", async () => {
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: {
              id: MODEL,
              architecture: { input_modalities: ["text"] },
              pricing: { prompt: "0.00000015", completion: "0.0000006", request: "0" },
            },
          }),
          { status: 200 },
        ),
    );
    const snapshot = await resolveOpenRouterModelMetadata({
      modelId: MODEL,
      cache: { read: async () => undefined, write: async () => {} },
      maxAgeMs: DAY,
      now: () => NOW,
      fetch,
    });
    expect(snapshot?.pricing).toEqual({ prompt: "0.00000015", completion: "0.0000006" });
    expect(parseOpenRouterModelMetadataSnapshot(metadata(["text"]))).toEqual(metadata(["text"]));
  });

  it("drops prices that are not plain numbers", async () => {
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: {
              id: MODEL,
              architecture: { input_modalities: ["text"] },
              pricing: { prompt: "-1", completion: "free" },
            },
          }),
          { status: 200 },
        ),
    );
    const snapshot = await resolveOpenRouterModelMetadata({
      modelId: MODEL,
      cache: { read: async () => undefined, write: async () => {} },
      maxAgeMs: DAY,
      now: () => NOW,
      fetch,
    });
    expect(snapshot).toEqual({ modelId: MODEL, inputModalities: ["text"], fetchedAtMs: NOW });
  });
});

describe("Free Coach skips", () => {
  it("the fallback models, even when the config names some", async () => {
    const sent = stubOpenRouter(MODEL, {
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
    });
    const llm = new LLM(freeCoachConfig(), llmTestPorts());
    await llm.generate({ prompt: "How should I ride today?", caller: "chat" });
    expect(sent.at(-1)?.body).not.toHaveProperty("models");
  });
});
