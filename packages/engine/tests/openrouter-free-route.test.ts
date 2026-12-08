import { afterEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../../core/src/config.js";
import { engineConfigFromConfig } from "../../core/src/agent/engine-host-adapter.js";
import { bundledAcceptedCatalog } from "../../core/src/model-catalog.js";
import type { UsageLedgerLine } from "../src/host-ports.js";
import { LLM } from "../src/llm.js";
import { llmTestPorts } from "./helpers/base-agent-config.js";
import {
  OPENROUTER_TEST_BASE_URL,
  stubOpenRouter,
  type OpenRouterWireUsage,
} from "./helpers/openrouter-wire.js";

const FREE_ROUTER = "openrouter/free";
const CURATED_FREE = ["google/gemma-4-31b-it:free", "nvidia/nemotron-3-ultra-550b-a55b:free"];
const PAID = "deepseek/deepseek-v4.1-flash-1017";
const ATTRIBUTION_HEADER = /referer|referrer|title|x-openrouter/iu;

afterEach(() => {
  vi.unstubAllGlobals();
});

function engineConfig(model: string) {
  const config: Config = {
    dataSource: "platform",
    llm: {
      provider: "openrouter",
      model,
      apiKey: "test-placeholder",
      baseUrl: OPENROUTER_TEST_BASE_URL,
    },
    intervals: { apiKey: "", athleteId: "0" },
    telegram: { botToken: "" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
    },
    contextWindowTokens: 200_000,
    dataDir: "/nonexistent/openrouter-free-route",
  };
  return engineConfigFromConfig(config, { catalog: bundledAcceptedCatalog() });
}

function usage(cost?: number): OpenRouterWireUsage {
  return {
    prompt_tokens: 1_200,
    completion_tokens: 300,
    total_tokens: 1_500,
    ...(cost === undefined ? {} : { cost }),
  };
}

async function generate(input: {
  readonly model: string;
  readonly answeredBy: string;
  readonly cost?: number;
  readonly mode: "generate" | "stream";
}) {
  const sent = stubOpenRouter(input.answeredBy, usage(input.cost));
  const lines: UsageLedgerLine[] = [];
  let now = 1_000;
  const llm = new LLM(engineConfig(input.model), {
    ...llmTestPorts(),
    usage: { append: (line: UsageLedgerLine) => lines.push(line) },
    now: () => now++,
  });
  await llm.generate({
    prompt: "How should I ride today?",
    caller: input.mode === "stream" ? "chat" : "flush",
  });
  return { sent, lines };
}

describe("OpenRouter free route on the wire", () => {
  it.each(["generate", "stream"] as const)(
    "sends the free router with only the curated free fallbacks (%s)",
    async (mode) => {
      const { sent } = await generate({ model: FREE_ROUTER, answeredBy: FREE_ROUTER, mode });

      expect(sent).toHaveLength(1);
      expect(sent[0]?.body).toMatchObject({ model: FREE_ROUTER, models: CURATED_FREE });
    },
  );

  it.each([FREE_ROUTER, PAID])("sends no attribution headers for %s", async (model) => {
    const { sent } = await generate({ model, answeredBy: model, cost: 0, mode: "stream" });

    const names = Object.keys(sent[0]?.headers ?? {});
    expect(names).toContain("authorization");
    expect(names.filter((name) => ATTRIBUTION_HEADER.test(name))).toEqual([]);
  });
});

describe("OpenRouter free route spend", () => {
  it.each(["generate", "stream"] as const)(
    "records a provider-reported and a catalog cost of zero (%s)",
    async (mode) => {
      const { lines } = await generate({
        model: FREE_ROUTER,
        answeredBy: FREE_ROUTER,
        cost: 0,
        mode,
      });

      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ model: FREE_ROUTER, providerReportedCostUsd: 0 });
      expect(lines[0]?.cost?.total).toBe(0);
    },
  );

  it.each(["generate", "stream"] as const)(
    "prices tokens at the free route's zero rates when OpenRouter reports no cost (%s)",
    async (mode) => {
      const { lines } = await generate({ model: FREE_ROUTER, answeredBy: FREE_ROUTER, mode });

      expect(lines[0]?.providerReportedCostUsd).toBeUndefined();
      expect(lines[0]).toMatchObject({ inputTokens: 1_200, outputTokens: 300 });
      expect(lines[0]?.cost).toEqual({
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: 0,
      });
    },
  );

  it.each(["generate", "stream"] as const)(
    "records a zero cost when a curated free fallback answers (%s)",
    async (mode) => {
      const { lines } = await generate({
        model: FREE_ROUTER,
        answeredBy: CURATED_FREE[0] ?? "",
        mode,
      });

      expect(lines[0]?.model).toBe(CURATED_FREE[0]);
      expect(lines[0]?.cost?.total).toBe(0);
    },
  );
});
