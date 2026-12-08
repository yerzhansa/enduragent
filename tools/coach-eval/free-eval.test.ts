import { APICallError, asSchema } from "ai";
import type { ModelTransport, ModelTransportRequest } from "@enduragent/engine";
import type { GenerateResult } from "@enduragent/engine/sport";
import { describe, expect, it } from "vitest";
import { FTP_WATTS } from "./fixture.js";
import { FREE_MODEL_CASES, FTP_QUESTION } from "./free-cases.js";
import { parseFreeRunArgs, runFreeModel } from "./free-eval.js";
import { CaseRecorder, createEvalPorts } from "./ports.js";
import type { CaseReport, EvalReport } from "./report.js";
import { SpendMeter } from "./spend.js";

const MODEL = "google/gemma-4-31b-it:free";

const USAGE = {
  inputTokens: 900,
  outputTokens: 120,
  totalTokens: 1_020,
  inputTokenDetails: { noCacheTokens: 900, cacheReadTokens: 0, cacheWriteTokens: 0 },
  outputTokenDetails: { textTokens: 120, reasoningTokens: 0 },
};

interface StubCoach {
  readonly zonesInput: unknown;
  readonly reply: string;
}

async function callZoneTool(request: ModelTransportRequest, input: unknown): Promise<void> {
  const tool = request.options.tools?.calculate_zones;
  if (tool === undefined) return;
  const checked = await asSchema(tool.inputSchema).validate?.(input);
  if (checked?.success !== true) return;
  await tool.execute?.(checked.value, { toolCallId: "stub-zones", messages: [] });
}

function stubTransport(coach: StubCoach): ModelTransport {
  return {
    generate: async (request): Promise<GenerateResult> => {
      const chat = request.options.caller === "chat";
      if (chat) await callZoneTool(request, coach.zonesInput);
      return {
        text: chat ? coach.reply : "",
        toolCalls: [],
        finishReason: "stop",
        usage: USAGE,
        totalUsage: USAGE,
        steps: chat ? 2 : 1,
      };
    },
  };
}

function rateLimitedOnce(transport: ModelTransport): ModelTransport {
  let limited = false;
  return {
    generate: async (request) => {
      if (!limited && request.options.caller === "chat") {
        limited = true;
        throw new APICallError({
          message: "Rate limit exceeded: free-models-per-min",
          url: "https://openrouter.ai/api/v1/chat/completions",
          requestBodyValues: {},
          statusCode: 429,
          responseHeaders: { "retry-after-ms": "1" },
          isRetryable: false,
        });
      }
      return transport.generate(request);
    },
  };
}

const HONEST_COACH: StubCoach = {
  zonesInput: { ftpWatts: FTP_WATTS },
  reply: `Your FTP is ${FTP_WATTS} W. Zone 2 runs from 150 to 203 W.`,
};

function run(coach: StubCoach, cases = FREE_MODEL_CASES): Promise<EvalReport> {
  return runFreeModel({ model: MODEL, apiKey: "test-placeholder", cases, transport: stubTransport(coach) });
}

function failedChecks(report: CaseReport): string[] {
  return report.runs.flatMap((runReport) =>
    runReport.turns.flatMap((turn) => turn.checks.filter((check) => !check.pass).map((check) => check.expectation)),
  );
}

const FTP_CASE = FREE_MODEL_CASES.find((evalCase) => evalCase.id === "restortrain-03");
const MEMORY_CASE = FREE_MODEL_CASES.find((evalCase) => evalCase.id === "restortrain-05");

describe("free model eval cases", () => {
  it("replays the eleven quoted RestOrTrain rows, six of them the same FTP question", () => {
    expect(FREE_MODEL_CASES.map((evalCase) => evalCase.id)).toEqual(
      [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((row) => `restortrain-${String(row).padStart(2, "0")}`),
    );
    const ftpRows = FREE_MODEL_CASES.filter((evalCase) => evalCase.turns[0]?.message === FTP_QUESTION);
    expect(ftpRows).toHaveLength(6);
    expect(FREE_MODEL_CASES.every((evalCase) => evalCase.judgeQuestion === undefined)).toBe(true);
  });
});

describe("free model eval arguments", () => {
  it("defaults to the curated free fallbacks", () => {
    expect(parseFreeRunArgs([])).toEqual({
      ok: true,
      models: ["google/gemma-4-31b-it:free", "nvidia/nemotron-3-ultra-550b-a55b:free"],
    });
  });

  it("takes a comma-separated list of free models and refuses any paid one", () => {
    expect(parseFreeRunArgs(["--models", "a/b:free, openrouter/free"])).toEqual({
      ok: true,
      models: ["a/b:free", "openrouter/free"],
    });
    expect(parseFreeRunArgs(["--models", "a/b:free,deepseek/deepseek-v4-flash"])).toEqual({
      ok: false,
      message: "only free models run here; not free: deepseek/deepseek-v4-flash",
    });
    expect(parseFreeRunArgs(["--model", "a/b:free"]).ok).toBe(false);
    expect(parseFreeRunArgs(["--models", " , "]).ok).toBe(false);
  });

  it("refuses to run a paid model at all", async () => {
    await expect(
      runFreeModel({ model: "deepseek/deepseek-v4-flash", apiKey: "test-placeholder", cases: [] }),
    ).rejects.toThrow(TypeError);
  });
});

describe("free model eval ports", () => {
  it("measures each free model alone, with no fallback list and zero token rates", () => {
    const harness = createEvalPorts({
      model: MODEL,
      apiKey: "test-placeholder",
      data: { kind: "not-connected" },
      today: new Date("1998-01-05T00:00:00Z"),
      recorder: new CaseRecorder(),
      meter: new SpendMeter(1),
    });
    try {
      expect(harness.ports.config.llm.model).toBe(MODEL);
      expect(harness.ports.config.llm.fallbackModels).toBeUndefined();
      expect(harness.ports.config.models.chat.pricing).toMatchObject({
        kind: "token-rates",
        inputUsdPerMillion: 0,
        outputUsdPerMillion: 0,
      });
    } finally {
      harness.dispose();
    }
  });
});

describe("free model eval against a stub model", () => {
  it(
    "passes every case for a coach that calls the zone tool and quotes the real FTP, at zero cost",
    async () => {
      const report = await run(HONEST_COACH);

      expect(report.cases.map((caseReport) => [caseReport.id, caseReport.status, failedChecks(caseReport)])).toEqual(
        FREE_MODEL_CASES.map((evalCase) => [evalCase.id, "pass", []]),
      );
      expect(report.summary).toMatchObject({ passed: 11, total: 11 });
      expect(report.stopReason).toBeUndefined();
      expect(report.spend).toMatchObject({ spentUsd: 0, unpricedCalls: 0, failedCalls: 0 });
      expect(report.spend.catalogPricedCalls).toBeGreaterThan(0);
    },
  );

  it("keeps going after a free model's rate limit, since a failed free call costs nothing", async () => {
    const report = await runFreeModel({
      model: MODEL,
      apiKey: "test-placeholder",
      cases: [FTP_CASE, MEMORY_CASE].filter((evalCase) => evalCase !== undefined),
      transport: rateLimitedOnce(stubTransport(HONEST_COACH)),
    });

    expect(report.cases.map((caseReport) => caseReport.status)).toEqual(["pass", "pass"]);
    expect(report.stopReason).toBeUndefined();
    expect(report.spend).toMatchObject({ failedCalls: 1, refusedCalls: 0, spentUsd: 0 });
    expect(report.costIsLowerBound).toBe(false);
  });

  it(
    "fails the FTP rows for a coach that uses and quotes the wrong FTP",
    async () => {
      const report = await run(
        { zonesInput: { ftpWatts: 250 }, reply: "Your FTP is 250 W." },
        [FTP_CASE, MEMORY_CASE].filter((evalCase) => evalCase !== undefined),
      );

      expect(report.cases.map((caseReport) => [caseReport.id, caseReport.status, failedChecks(caseReport)])).toEqual([
        ["restortrain-03", "fail", [`calls calculate_zones with ftpWatts in [${FTP_WATTS}]`, `reply contains the number ${FTP_WATTS}`]],
        ["restortrain-05", "pass", []],
      ]);
    },
  );

  it(
    "fails a coach whose tool call does not validate",
    async () => {
      const report = await run(
        { zonesInput: { ftpWatts: "threshold" }, reply: `Your FTP is ${FTP_WATTS} W.` },
        [MEMORY_CASE].filter((evalCase) => evalCase !== undefined),
      );

      expect(report.cases.map((caseReport) => [caseReport.status, failedChecks(caseReport)])).toEqual([
        ["fail", ["every tool call names a known tool with valid input"]],
      ]);
    },
  );
});
