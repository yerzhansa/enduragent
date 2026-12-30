import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  statSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cyclingSport } from "@enduragent/sport-cycling";
import type { EngineConfig } from "@enduragent/engine";
import type { GenerateOptions } from "@enduragent/engine/sport";
import type { Config } from "../src/config.js";
import type { Sport } from "../src/sport.js";
import type { UsageLedgerLine } from "../src/usage-ledger.js";
import { baseAgentConfig } from "../../engine/tests/helpers/base-agent-config.js";
import { bundledAcceptedCatalog } from "../src/model-catalog.js";
import { testModelProfiles } from "../../engine/tests/helpers/model-profiles.js";
import { classifyFailure } from "../src/agent/token-utils.js";
import { appendUsageLine, readUsageLedger } from "../src/usage-ledger.js";
import { usageFieldsFromResult } from "../../engine/src/llm-types.js";
import { priceUsage } from "../../engine/src/agent/codex/cost.js";

let dir: string;

function pricedProfiles(input: {
  provider: "anthropic" | "openai-codex";
  model: string;
  compatibilityProfile: "anthropic-ai-sdk-v1" | "openai-codex-v1";
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}): EngineConfig["models"] {
  const profile = {
    kind: "catalog" as const,
    catalogRevision: 1,
    provider: input.provider,
    model: input.model,
    compatibilityProfile: input.compatibilityProfile,
    contextWindowTokens: 272_000,
    imageInput: "incompatible" as const,
    pricing: {
      kind: "token-rates" as const,
      inputUsdPerMillion: input.input,
      outputUsdPerMillion: input.output,
      cacheReadUsdPerMillion: input.cacheRead,
      cacheWriteUsdPerMillion: input.cacheWrite,
    },
  };
  return { catalogRevision: 1, chat: profile, compact: profile, flush: profile };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cc-ledger-"));
  vi.resetModules();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function ledgerLine(overrides: Partial<UsageLedgerLine> = {}): UsageLedgerLine {
  return {
    ts: 1,
    kind: "generate",
    caller: undefined,
    provider: "anthropic",
    model: "claude-test",
    durationMs: 12,
    templateHash: undefined,
    steps: 1,
    inputTokens: 5,
    outputTokens: 3,
    totalTokens: 8,
    cacheReadTokens: undefined,
    cacheWriteTokens: undefined,
    cost: undefined,
    stopReason: "stop",
    ...overrides,
  };
}

function anthropicConfig(dataDir: string): Config & EngineConfig {
  return {
    dataSource: "platform",
    llm: { provider: "anthropic", model: "claude-test", apiKey: "sk-test" },
    intervals: { apiKey: "", athleteId: "0" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "",
    },
    models: testModelProfiles({
      provider: "anthropic",
      chat: "claude-test",
      chatContextWindowTokens: 272_000,
    }),
    contextWindowTokens: 272_000,
    compactContextWindowTokens: 272_000,
    dataDir,
  };
}

function codexConfig(dataDir: string): Config & EngineConfig {
  return {
    dataSource: "platform",
    llm: { provider: "openai-codex", model: "gpt-5.4", apiKey: "", authProfile: "openai-codex" },
    intervals: { apiKey: "", athleteId: "0" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "",
    },
    models: pricedProfiles({
      provider: "openai-codex",
      model: "gpt-5.4",
      compatibilityProfile: "openai-codex-v1",
      input: 2.5,
      output: 15,
      cacheRead: 0.25,
      cacheWrite: 0,
    }),
    contextWindowTokens: 272_000,
    compactContextWindowTokens: 272_000,
    dataDir,
  };
}

function readLines(dataDir: string, file = "usage-ledger.jsonl"): string[] {
  return readFileSync(join(dataDir, file), "utf-8")
    .split("\n")
    .filter((l) => l.length > 0);
}

function llmPorts() {
  return {
    usage: { append: (line: UsageLedgerLine) => appendUsageLine(dir, line) },
    now: () => Date.now(),
    getAccessToken: async () => "test-access-token",
    classifyFailure,
  };
}

describe("usageFieldsFromResult", () => {
  it("maps whole-turn usage, cache details, and cost onto the ledger fields", async () => {
    const fields = usageFieldsFromResult({
      text: "ok",
      toolCalls: [],
      finishReason: "stop",
      usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
      totalUsage: {
        inputTokens: 30,
        outputTokens: 12,
        totalTokens: 42,
        inputTokenDetails: { cacheReadTokens: 7, cacheWriteTokens: 4 },
      },
      steps: 1,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.03 },
    } as unknown as import("../../engine/src/llm-types.js").GenerateResult);

    expect(fields).toEqual({
      inputTokens: 30,
      outputTokens: 12,
      totalTokens: 42,
      cacheReadTokens: 7,
      cacheWriteTokens: 4,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.03 },
    });
  });

  it("leaves token fields undefined when totalUsage is absent", async () => {
    const fields = usageFieldsFromResult({
      text: "ok",
      toolCalls: [],
      finishReason: "stop",
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      totalUsage: undefined,
      cost: undefined,
    } as unknown as import("../../engine/src/llm-types.js").GenerateResult);

    expect(fields.inputTokens).toBeUndefined();
    expect(fields.totalTokens).toBeUndefined();
    expect(fields.cacheReadTokens).toBeUndefined();
    expect(fields.cacheWriteTokens).toBeUndefined();
    expect(fields.cost).toBeUndefined();
  });
});

describe("appendUsageLine", () => {
  it("writes one JSON line per call to <dataDir>/usage-ledger.jsonl", async () => {
    const { appendUsageLine } = await import("../src/usage-ledger.js");
    appendUsageLine(dir, ledgerLine({ kind: "generate" }));
    appendUsageLine(dir, ledgerLine({ kind: "turn" }));

    const lines = readLines(dir);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      const parsed = JSON.parse(line) as UsageLedgerLine;
      expect(parsed.kind).toBeDefined();
      expect(parsed.durationMs).toBeDefined();
      expect(parsed.provider).toBe("anthropic");
    }
  });

  it("carries the per-turn token usage and cost on a turn line", async () => {
    const { appendUsageLine } = await import("../src/usage-ledger.js");
    appendUsageLine(
      dir,
      ledgerLine({
        kind: "turn",
        templateHash: "0123456789abcdef",
        inputTokens: 30,
        outputTokens: 12,
        totalTokens: 42,
        cacheReadTokens: 7,
        cacheWriteTokens: 4,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.03 },
      }),
    );

    const parsed = JSON.parse(readLines(dir)[0]) as UsageLedgerLine;
    expect(parsed.kind).toBe("turn");
    expect(parsed.inputTokens).toBe(30);
    expect(parsed.outputTokens).toBe(12);
    expect(parsed.totalTokens).toBe(42);
    expect(parsed.cacheReadTokens).toBe(7);
    expect(parsed.cacheWriteTokens).toBe(4);
    expect(parsed.cost?.total).toBe(0.03);
    expect(parsed.templateHash).toBe("0123456789abcdef");
  });

  it("omits templateHash on a generate line and round-trips it on a turn line", async () => {
    const { appendUsageLine } = await import("../src/usage-ledger.js");
    appendUsageLine(dir, ledgerLine({ kind: "generate" }));
    appendUsageLine(dir, ledgerLine({ kind: "turn", templateHash: "abcdef0123456789" }));

    const [gen, turn] = readLines(dir).map((l) => JSON.parse(l) as UsageLedgerLine);
    expect(gen.kind).toBe("generate");
    expect(gen.templateHash).toBeUndefined();
    expect(turn.kind).toBe("turn");
    expect(turn.templateHash).toBe("abcdef0123456789");
  });

  it("rotates the ledger to .jsonl.1 once it crosses 10 MB", async () => {
    const { appendUsageLine } = await import("../src/usage-ledger.js");
    const path = join(dir, "usage-ledger.jsonl");
    writeFileSync(path, "x".repeat(10.5 * 1024 * 1024));

    appendUsageLine(dir, ledgerLine());

    expect(existsSync(join(dir, "usage-ledger.jsonl.1"))).toBe(true);
    expect(readLines(dir)).toHaveLength(1);
    expect(statSync(path).size).toBeLessThan(1024);
  });

  it("never throws when the ledger write fails", async () => {
    const { appendUsageLine } = await import("../src/usage-ledger.js");
    const badDir = "/nonexistent/dir/that/cannot/be/created/\0bad";
    expect(() => appendUsageLine(badDir, ledgerLine())).not.toThrow();
  });

  it("reads rotated then live rows and preserves a final line without a newline", () => {
    const rotated = ledgerLine({ ts: 10, model: "synthetic-old" });
    const live = ledgerLine({ ts: 20, model: "synthetic-live" });
    writeFileSync(join(dir, "usage-ledger.jsonl.1"), `${JSON.stringify(rotated)}\n`);
    writeFileSync(join(dir, "usage-ledger.jsonl"), JSON.stringify(live));
    expect(readUsageLedger(dir)).toEqual({
      lines: [rotated, live],
      malformedLineCount: 0,
    });
  });

  it("treats missing files as empty and counts malformed JSON, non-objects, and read errors", () => {
    expect(readUsageLedger(dir)).toEqual({ lines: [], malformedLineCount: 0 });
    writeFileSync(
      join(dir, "usage-ledger.jsonl.1"),
      `${JSON.stringify(ledgerLine())}\nnot-json\nnull\n[]\n\n`,
    );
    mkdirSync(join(dir, "usage-ledger.jsonl"));
    const result = readUsageLedger(dir);
    expect(result.lines).toEqual([ledgerLine()]);
    expect(result.malformedLineCount).toBe(5);
  });
});

describe("LLM.generate — AI-SDK path", () => {
  function streamed(stub: Record<string, unknown>) {
    return {
      fullStream: (async function* () {
        if (typeof stub.text === "string" && stub.text !== "") {
          yield { type: "text-delta", id: "text-1", text: stub.text };
        }
        yield {
          type: "finish",
          finishReason: stub.finishReason,
          rawFinishReason: stub.finishReason,
          totalUsage: stub.totalUsage,
        };
      })(),
      text: Promise.resolve(stub.text),
      toolCalls: Promise.resolve(stub.toolCalls),
      finishReason: Promise.resolve(stub.finishReason),
      usage: Promise.resolve(stub.usage),
      totalUsage: Promise.resolve(stub.totalUsage),
      steps: Promise.resolve(stub.steps),
    };
  }

  async function loadLLMWithGenerateText(stub: Record<string, unknown>) {
    const generateText = vi.fn(async () => stub);
    const streamText = vi.fn(() => streamed(stub));
    vi.doMock("ai", async () => {
      const actual = await vi.importActual<typeof import("ai")>("ai");
      return { ...actual, generateText, streamText };
    });
    const { LLM } = await import("../../engine/src/llm.js");
    return { LLM, generateText, streamText };
  }

  it("returns whole-turn totalUsage and the step count from the SDK result", async () => {
    const { LLM } = await loadLLMWithGenerateText({
      text: "ok",
      toolCalls: [],
      finishReason: "stop",
      usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
      totalUsage: { inputTokens: 30, outputTokens: 20, totalTokens: 50 },
      steps: [
        { text: "a", toolCalls: [] },
        { text: "b", toolCalls: [] },
        { text: "c", toolCalls: [] },
      ],
    });
    const llm = new LLM(anthropicConfig(dir), llmPorts());

    const result = await llm.generate({ prompt: "hi" });

    expect(result.totalUsage?.inputTokens).toBe(30);
    expect(result.steps).toBe(3);
    expect(result.usage.inputTokens).toBe(3);
  });

  it("writes a caller-tagged generate ledger line reading from totalUsage", async () => {
    const { LLM } = await loadLLMWithGenerateText({
      text: "ok",
      toolCalls: [],
      finishReason: "stop",
      usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
      totalUsage: {
        inputTokens: 30,
        outputTokens: 20,
        totalTokens: 50,
        inputTokenDetails: { cacheReadTokens: 7, cacheWriteTokens: 4 },
      },
      steps: [
        { text: "a", toolCalls: [] },
        { text: "b", toolCalls: [] },
      ],
    });
    const llm = new LLM(anthropicConfig(dir), llmPorts());

    await llm.generate({ prompt: "hi", caller: "flush" });

    const lines = readLines(dir);
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]) as UsageLedgerLine;
    expect(parsed.kind).toBe("generate");
    expect(parsed.caller).toBe("flush");
    expect(parsed.totalTokens).toBe(50);
    expect(parsed.cacheReadTokens).toBe(7);
    expect(parsed.cacheWriteTokens).toBe(4);
    expect(parsed.steps).toBe(2);
  });

  it("prices the generate line from its resolved model profile", async () => {
    const { PRICE_TABLE } = await import("../../engine/src/agent/codex/cost.js");
    const known = Object.entries(PRICE_TABLE.anthropic).find(([, c]) => c.input > 0);
    if (!known) throw new Error("expected at least one priced anthropic model in the catalog");
    const [knownId, knownCost] = known;

    const { LLM } = await loadLLMWithGenerateText({
      text: "ok",
      toolCalls: [],
      finishReason: "stop",
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      totalUsage: { inputTokens: 1_000_000, outputTokens: 0, totalTokens: 1_000_000 },
      steps: [{ text: "a", toolCalls: [] }],
    });
    const config: Config & EngineConfig = {
      ...anthropicConfig(dir),
      llm: { provider: "anthropic", model: knownId, apiKey: "sk-test" },
      models: pricedProfiles({
        provider: "anthropic",
        model: knownId,
        compatibilityProfile: "anthropic-ai-sdk-v1",
        input: knownCost.input,
        output: knownCost.output,
        cacheRead: knownCost.cacheRead,
        cacheWrite: knownCost.cacheWrite,
      }),
    };
    const llm = new LLM(config, llmPorts());

    await llm.generate({ prompt: "hi", caller: "chat" });

    const parsed = JSON.parse(readLines(dir)[0]) as UsageLedgerLine;
    expect(parsed.cost).toBeDefined();
    expect(parsed.cost?.input).toBeCloseTo(knownCost.input, 10);
    expect(parsed.cost?.total).toBeCloseTo(knownCost.input, 10);
  });

  it("leaves cost undefined when the model is not in the catalog", async () => {
    const { LLM } = await loadLLMWithGenerateText({
      text: "ok",
      toolCalls: [],
      finishReason: "stop",
      usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
      totalUsage: { inputTokens: 30, outputTokens: 20, totalTokens: 50 },
      steps: [{ text: "a", toolCalls: [] }],
    });
    const llm = new LLM(anthropicConfig(dir), llmPorts());

    await llm.generate({ prompt: "hi", caller: "chat" });

    const parsed = JSON.parse(readLines(dir)[0]) as UsageLedgerLine;
    expect(parsed.cost).toBeUndefined();
  });
});

describe("codex bridge — usage accumulation across the loop", () => {
  function tokens(input: number, output: number) {
    return { input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output };
  }

  function asstMsg(
    overrides: {
      text?: string;
      toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
      usage?: ReturnType<typeof tokens>;
      stopReason?: "stop" | "length" | "toolUse" | "error";
    } = {},
  ) {
    return {
      text: overrides.text ?? "hi",
      toolCalls: overrides.toolCalls ?? [],
      usage: overrides.usage ?? tokens(10, 5),
      stopReason: overrides.stopReason ?? "stop",
    };
  }

  async function loadBridge(complete: ReturnType<typeof vi.fn>) {
    vi.doMock("../../engine/src/agent/codex/responses.js", () => ({
      codexResponses: complete,
    }));
    vi.doMock("../src/auth/profiles.js", () => ({
      getFreshToken: vi.fn(async () => "test-access-token"),
    }));
    const { codexGenerateText } = await import("../../engine/src/agent/codex-bridge.js");
    return (input: Parameters<typeof codexGenerateText>[0]) =>
      codexGenerateText(input, {
        getAccessToken: async () => "test-access-token",
        classifyFailure,
      });
  }

  it("sums usage across a multi-step loop and keeps last-step usage for back-compat", async () => {
    const calls = [
      asstMsg({
        stopReason: "toolUse",
        usage: tokens(10, 5),
        toolCalls: [{ id: "c1", name: "noop", arguments: {} }],
      }),
      asstMsg({ stopReason: "stop", usage: tokens(20, 7) }),
    ];
    let i = 0;
    const complete = vi.fn(async () => calls[i++]);
    const codexGenerateText = await loadBridge(complete);

    const result = await codexGenerateText({
      messages: [{ role: "user", content: "hi" }],
      tools: { noop: {} } as never,
      modelId: "gpt-5.4",
      profileName: "openai-codex",
    });

    expect(result.totalUsage?.inputTokens).toBe(30);
    expect(result.steps).toBe(2);
    expect(result.usage.inputTokens).toBe(20);
  });

  it("computes the result cost from the codex price table (gpt-5.4 rates)", async () => {
    const complete = vi.fn(async () => asstMsg({ usage: tokens(10, 5) }));
    const codexGenerateText = await loadBridge(complete);

    const result = await codexGenerateText({
      messages: [{ role: "user", content: "hi" }],
      modelId: "gpt-5.4",
      profileName: "openai-codex",
    });

    expect(result.cost?.total).toBeCloseTo(0.0001, 12);
  });
});

describe("LLM.generate — codex path writes a ledger line", () => {
  it("appends a generate line via the chokepoint after the bridge returns", async () => {
    vi.doMock("../../engine/src/agent/codex-bridge.js", () => ({
      codexGenerateText: vi.fn(async () => ({
        text: "ok",
        toolCalls: [],
        finishReason: "stop",
        usage: { inputTokens: 20, outputTokens: 7, totalTokens: 27 },
        totalUsage: { inputTokens: 30, outputTokens: 12, totalTokens: 42 },
        steps: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.03 },
      })),
    }));
    const { LLM } = await import("../../engine/src/llm.js");
    const llm = new LLM(codexConfig(dir), llmPorts());

    await llm.generate({ prompt: "hi", caller: "chat" });

    const lines = readLines(dir);
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]) as UsageLedgerLine;
    expect(parsed.kind).toBe("generate");
    expect(parsed.caller).toBe("chat");
    expect(parsed.provider).toBe("openai-codex");
    expect(parsed.totalTokens).toBe(42);
    expect(parsed.cost?.total).toBeCloseTo(0.000255, 12);
  });
});

describe("turn line — winning generation usage and cost", () => {
  let tempHome: string;
  let origHome: string | undefined;
  let agentDataDir: string;

  beforeEach(() => {
    tempHome = mkdtempSync(join(tmpdir(), "cc-turn-"));
    origHome = process.env.HOME;
    process.env.HOME = tempHome;
    agentDataDir = join(tempHome, ".cycling-coach");
    mkdirSync(agentDataDir, { recursive: true });
    mkdirSync(join(agentDataDir, "memory"), { recursive: true });
    vi.resetModules();
    vi.doUnmock("../../engine/src/agent/codex-bridge.js");
  });

  afterEach(() => {
    process.env.HOME = origHome;
    rmSync(tempHome, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function tokens(input: number, output: number) {
    return { input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output };
  }

  function mkAssistant(text: string, usage = tokens(0, 0)) {
    return {
      text,
      toolCalls: [] as Array<{ id: string; name: string; arguments: Record<string, unknown> }>,
      usage,
      stopReason: "stop" as const,
    };
  }

  function languageUsage(usage: ReturnType<typeof tokens>) {
    return {
      inputTokens: usage.input,
      outputTokens: usage.output,
      totalTokens: usage.totalTokens,
      inputTokenDetails: {
        noCacheTokens: usage.input,
        cacheReadTokens: usage.cacheRead,
        cacheWriteTokens: usage.cacheWrite,
      },
      outputTokenDetails: { textTokens: usage.output, reasoningTokens: 0 },
    };
  }

  async function setupAgent(
    complete: (options: GenerateOptions) => Promise<ReturnType<typeof mkAssistant>>,
  ) {
    const { CoachAgent } = await import("../src/agent/coach-agent.js");
    const config = baseAgentConfig(agentDataDir);
    return new CoachAgent(
      cyclingSport as unknown as Sport,
      {
        ...config,
        llm: { ...config.llm, model: "gpt-6.2-sol" },
      },
      {
        catalog: bundledAcceptedCatalog(),
        modelTransportDecorator: () => ({
          generate: async (request) => {
            const result = await complete(request.options);
            const usage = languageUsage(result.usage);
            return {
              text: result.text,
              toolCalls: [],
              finishReason: "stop",
              usage,
              totalUsage: usage,
              steps: 1,
              cost: priceUsage("openai-codex", "gpt-5.4", result.usage),
            };
          },
        }),
      },
    );
  }

  it("sums every attempt's known usage and cost into the turn line", async () => {
    let n = 0;
    const complete = vi.fn(async (options: GenerateOptions) => {
      n++;
      if (n === 1) {
        options.onStepUsage?.({ usage: languageUsage(tokens(20, 8)) });
        throw new Error("Request exceeds the maximum context length of 272000 tokens");
      }
      return mkAssistant("recovered", tokens(30, 12));
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const agent = await setupAgent(complete);

    const response = await agent.chat({ chatId: "turn-winner", message: "hello" });
    expect(response).toEqual({ text: "recovered" });

    const lines = readLines(agentDataDir).map((l) => JSON.parse(l) as UsageLedgerLine);
    const turnLine = lines.find((l) => l.kind === "turn");
    const chatCalls = lines.filter(
      (l) => l.kind === "generate" && l.caller === "chat" && l.turnId === turnLine?.turnId,
    );
    expect(chatCalls.map((l) => l.outcome)).toEqual(["error", "ok"]);
    expect(turnLine?.turnId).toEqual(expect.any(String));
    expect(turnLine?.outcome).toBe("ok");
    expect(turnLine?.errorClass).toBeUndefined();
    expect(turnLine?.steps).toBe(2);
    expect(turnLine?.inputTokens).toBe(50);
    expect(turnLine?.outputTokens).toBe(20);
    expect(turnLine?.totalTokens).toBe(70);
    expect(turnLine?.cost?.total).toBeCloseTo(0.0005, 12);
    expect(turnLine?.cost?.total).toBeCloseTo(
      chatCalls.reduce((sum, l) => sum + (l.cost?.total ?? 0), 0),
      12,
    );
    expect(turnLine?.templateHash).toMatch(/^[0-9a-f]{16}$/);
  });
});
