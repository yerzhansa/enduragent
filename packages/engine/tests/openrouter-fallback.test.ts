import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { UsageLedgerLine } from "../src/host-ports.js";
import { LLM } from "../src/llm.js";
import { llmTestPorts } from "./helpers/base-agent-config.js";
import {
  OPENROUTER_TEST_BASE_URL,
  openRouterTestConfig,
  stubOpenRouter,
} from "./helpers/openrouter-wire.js";

const PRIMARY = "synthetic/primary-model";
const SECOND = "synthetic/second-model";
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

const usage = {
  prompt_tokens: 120,
  completion_tokens: 30,
  total_tokens: 150,
  cost: REPORTED_COST_USD,
};

async function generate(
  fallbackModels: readonly string[] | undefined,
  answeredBy: string,
  mode: "generate" | "stream",
) {
  const sent = stubOpenRouter(answeredBy, usage);
  const lines: UsageLedgerLine[] = [];
  let now = 1_000;
  const llm = new LLM(openRouterTestConfig(PRIMARY, fallbackModels), {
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
      expect(sent[0]?.url).toBe(`${OPENROUTER_TEST_BASE_URL}/chat/completions`);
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
