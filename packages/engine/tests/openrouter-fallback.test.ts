import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { EngineConfig, UsageLedgerLine } from "../src/host-ports.js";
import { LLM } from "../src/llm.js";
import { llmTestPorts } from "./helpers/base-agent-config.js";
import { testModelProfiles } from "./helpers/model-profiles.js";

const PRIMARY = "synthetic/primary-model";
const SECOND = "synthetic/second-model";
const BASE_URL = "https://openrouter.test/api/v1";
const REPORTED_COST_USD = 0.0042;

const exporter = new InMemorySpanExporter();

beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});

afterEach(() => {
  exporter.reset();
  vi.unstubAllGlobals();
});

afterAll(() => {
  trace.disable();
});

function config(fallbackModels?: readonly string[]): EngineConfig {
  const models = testModelProfiles({
    provider: "openrouter",
    chat: PRIMARY,
    catalog: { compatibilityProfile: "openrouter-ai-sdk-v1", imageInput: "unknown" },
  });
  if (models.chat.kind !== "catalog") throw new Error("expected a catalog profile");
  return {
    dataSource: "platform",
    llm: {
      provider: "openrouter",
      model: PRIMARY,
      ["api" + "Key"]: "test-placeholder",
      baseUrl: BASE_URL,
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

const usage = {
  prompt_tokens: 120,
  completion_tokens: 30,
  total_tokens: 150,
  cost: REPORTED_COST_USD,
};

function completionBody(model: string): string {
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

function streamBody(model: string): string {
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

interface SentRequest {
  readonly url: string;
  readonly body: Record<string, unknown>;
}

function stubOpenRouter(answeredBy: string): SentRequest[] {
  const sent: SentRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      sent.push({ url: String(input), body });
      return body.stream === true
        ? new Response(streamBody(answeredBy), {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          })
        : new Response(completionBody(answeredBy), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
    }),
  );
  return sent;
}

async function generate(
  fallbackModels: readonly string[] | undefined,
  answeredBy: string,
  mode: "generate" | "stream",
) {
  const sent = stubOpenRouter(answeredBy);
  const lines: UsageLedgerLine[] = [];
  let now = 1_000;
  const llm = new LLM(config(fallbackModels), {
    ...llmTestPorts(),
    usage: { append: (line: UsageLedgerLine) => lines.push(line) },
    now: () => now++,
  });
  const result = await llm.generate({
    prompt: "How should I ride today?",
    caller: mode === "stream" ? "chat" : "flush",
  });
  return { sent, lines, result };
}

describe("OpenRouter fallback models", () => {
  it.each(["generate", "stream"] as const)(
    "sends the fallback list and records the model that answered (%s)",
    async (mode) => {
      const { sent, lines, result } = await generate([SECOND], SECOND, mode);

      expect(sent).toHaveLength(1);
      expect(sent[0]?.url).toBe(`${BASE_URL}/chat/completions`);
      expect(sent[0]?.body).toMatchObject({ model: PRIMARY, models: [SECOND] });
      expect(result.text).toBe("Ride easy today.");
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        kind: "generate",
        provider: "openrouter",
        model: SECOND,
        outcome: "ok",
        providerReportedCostUsd: REPORTED_COST_USD,
      });
      expect(lines[0]?.cost).toBeUndefined();
      expect(lines[0]?.catalogRevision).toBeUndefined();
    },
  );

  it.each(["generate", "stream"] as const)(
    "keeps the configured model and its estimate when the first choice answers (%s)",
    async (mode) => {
      const { sent, lines } = await generate([SECOND], PRIMARY, mode);

      expect(sent[0]?.body).toMatchObject({ model: PRIMARY, models: [SECOND] });
      expect(lines[0]).toMatchObject({
        model: PRIMARY,
        providerReportedCostUsd: REPORTED_COST_USD,
      });
      expect(lines[0]?.cost?.total).toBeGreaterThan(0);
    },
  );

  it.each(["generate", "stream"] as const)(
    "keeps the configured model when the first choice answers under another id (%s)",
    async (mode) => {
      const { lines } = await generate([SECOND], `${PRIMARY}-2026-11`, mode);

      expect(lines[0]).toMatchObject({
        model: PRIMARY,
        providerReportedCostUsd: REPORTED_COST_USD,
      });
      expect(lines[0]?.cost?.total).toBeGreaterThan(0);
    },
  );

  it.each(["generate", "stream"] as const)(
    "leaves the request and ledger unchanged without a fallback list (%s)",
    async (mode) => {
      const { sent, lines } = await generate(undefined, SECOND, mode);

      expect(sent[0]?.body.model).toBe(PRIMARY);
      expect(Object.hasOwn(sent[0]?.body ?? {}, "models")).toBe(false);
      expect(lines[0]).toMatchObject({
        model: PRIMARY,
        providerReportedCostUsd: REPORTED_COST_USD,
      });
      expect(lines[0]?.cost?.total).toBeGreaterThan(0);
    },
  );

  it("treats an empty fallback list as no list", async () => {
    const { sent } = await generate([], SECOND, "generate");

    expect(Object.hasOwn(sent[0]?.body ?? {}, "models")).toBe(false);
  });

  it("names the requested and the answering model on the model call span", async () => {
    await generate([SECOND], SECOND, "generate");

    const span = exporter.getFinishedSpans().find((item) => item.name === "llm.generate");
    expect(span?.attributes).toMatchObject({
      "gen_ai.request.model": PRIMARY,
      "gen_ai.response.model": SECOND,
    });
  });
});
