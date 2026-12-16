import { vi } from "vitest";
import type { EngineConfig } from "../../src/host-ports.js";
import { testModelProfiles } from "./model-profiles.js";

export const OPENROUTER_TEST_BASE_URL = "https://openrouter.test/api/v1";

export interface OpenRouterWireUsage {
  readonly prompt_tokens: number;
  readonly completion_tokens: number;
  readonly total_tokens: number;
  readonly cost?: number;
  readonly prompt_tokens_details?: {
    readonly cached_tokens: number;
    readonly cache_write_tokens?: number;
  };
}

export interface SentRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Record<string, unknown>;
}

export function openRouterTestConfig(
  model: string,
  fallbackModels?: readonly string[],
): EngineConfig {
  const models = testModelProfiles({
    provider: "openrouter",
    chat: model,
    catalog: { compatibilityProfile: "openrouter-ai-sdk-v1", imageInput: "unknown" },
  });
  if (models.chat.kind !== "catalog") throw new Error("expected a catalog profile");
  return {
    dataSource: "platform",
    llm: {
      provider: "openrouter",
      model,
      ["api" + "Key"]: "test-placeholder",
      baseUrl: OPENROUTER_TEST_BASE_URL,
      ...(fallbackModels === undefined ? {} : { fallbackModels }),
    } as EngineConfig["llm"],
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
    },
    models: {
      ...models,
      chat: {
        ...models.chat,
        pricing: {
          kind: "token-rates",
          inputUsdPerMillion: 1,
          outputUsdPerMillion: 2,
          cacheReadUsdPerMillion: 0.1,
          cacheWriteUsdPerMillion: 1,
        },
      },
    },
    contextWindowTokens: 100_000,
    compactContextWindowTokens: 100_000,
  };
}

function completionBody(model: string, usage: OpenRouterWireUsage): string {
  return JSON.stringify({
    id: "gen-test-1",
    object: "chat.completion",
    created: 1_700_000_000,
    model,
    provider: "SyntheticHost",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: "Ride easy today." },
        finish_reason: "stop",
      },
    ],
    usage,
  });
}

export function streamBody(model: string, usage: OpenRouterWireUsage): string {
  const chunk = (value: unknown): string => `data: ${JSON.stringify(value)}\n\n`;
  const base = { id: "gen-test-1", object: "chat.completion.chunk", created: 1_700_000_000, model };
  return [
    chunk({
      ...base,
      choices: [
        { index: 0, delta: { role: "assistant", content: "Ride easy" }, finish_reason: null },
      ],
    }),
    chunk({
      ...base,
      choices: [{ index: 0, delta: { content: " today." }, finish_reason: null }],
    }),
    chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }),
    chunk({ ...base, choices: [], usage }),
    "data: [DONE]\n\n",
  ].join("");
}

export function stubOpenRouter(answeredBy: string, usage: OpenRouterWireUsage): SentRequest[] {
  const sent: SentRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      sent.push({
        url: String(input),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body,
      });
      return body.stream === true
        ? new Response(streamBody(answeredBy, usage), {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          })
        : new Response(completionBody(answeredBy, usage), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
    }),
  );
  return sent;
}
