import { asSchema, type Tool } from "ai";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { ModelTransport, ModelTransportRequest } from "@enduragent/engine";
import type { GenerateResult } from "@enduragent/engine/sport";
import { PlanningReadModelSchema } from "@enduragent/coach-contract";
import { argumentMatches } from "./checks.js";
import {
  DESKTOP_CASES,
  DIFFERENT_WORKOUT_CASE,
  MISMATCH_CASE,
  PLAN_CHANGE_CASES,
  WORKOUT_CASES,
  activePlan,
  type DesktopCase,
} from "./desktop-cases.js";
import { parseDesktopRunArgs, runDesktopEval } from "./desktop-eval.js";
import {
  createPlanChangeCheckTool,
  createPlanChangeRequestTool,
} from "../../packages/engine/src/agent/plan-change-request-tool.js";

vi.hoisted(function fixTheClockBeforeTheCasesLoad() {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("1998-03-03T10:30:00.000Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

const HANG_LIMIT_MS = 100_000;

const PRICED = {
  inputTokens: 900,
  outputTokens: 120,
  totalTokens: 1_020,
  inputTokenDetails: { noCacheTokens: 900, cacheReadTokens: 0, cacheWriteTokens: 0 },
  outputTokenDetails: { textTokens: 120, reasoningTokens: 0 },
};

interface Call {
  readonly tool: string;
  readonly input: unknown;
}

interface Answer {
  readonly calls: readonly Call[];
  readonly reply: string;
}

const steady = (minutes: number, watts: number) => ({
  type: "steady",
  duration: { value: minutes, unit: "minutes" },
  power: { kind: "watts", value: watts },
});

const today = (): string => new Date().toISOString().slice(0, 10);

const easyRide = () => ({
  kind: "add-cycling",
  date: today(),
  workout: { name: "Easy ride", steps: [steady(40, 150)] },
});

const ninetyMinutes = () => ({
  kind: "add-cycling",
  date: today(),
  workout: {
    name: "Endurance blocks",
    steps: [
      {
        type: "ramp",
        duration: { value: 10, unit: "minutes" },
        power: { kind: "watts", low: 90, high: 100 },
      },
      { type: "set", repeat: 4, interval: steady(10, 120), recovery: steady(10, 100) },
    ],
  },
});

const prepare = (preparation: object): Call => ({
  tool: "prepare_workout_changes",
  input: { preparation },
});
const PLAN_CHANGE: Answer = {
  calls: [{ tool: "request_plan_change", input: {} }],
  reply: "I am checking the change below.",
};

function preparesWorkout(change: object = easyRide()): Answer {
  return {
    calls: [prepare({ kind: "complete", changes: [change] })],
    reply: "The workout is on the card below.",
  };
}

async function call(request: ModelTransportRequest, { tool, input }: Call): Promise<void> {
  const offered = request.options.tools?.[tool];
  if (offered === undefined) throw new Error(`${tool} was not offered`);
  const checked = await asSchema(offered.inputSchema).validate?.(input);
  if (checked?.success !== true) return;
  await offered.execute?.(checked.value, {
    toolCallId: `stub-${tool}`,
    messages: [],
    experimental_context: request.options.context,
  });
}

function coach(
  answer: (message: string) => Answer,
  systems: string[] = [],
  offered: Tool[] = [],
): ModelTransport {
  const answered = new Map<string, Answer>();
  return {
    generate: async (request): Promise<GenerateResult> => {
      let text = "no_preparation_required";
      if (request.options.caller === "chat" && request.options.tools !== undefined) {
        systems.push(request.options.system ?? "");
        const planChange = request.options.tools.request_plan_change;
        if (planChange !== undefined) offered.push(planChange);
        const message = JSON.stringify(request.options.messages?.at(-1)?.content ?? "");
        const next = answered.get(message) ?? answer(message);
        answered.set(message, next);
        for (const item of next.calls) await call(request, item);
        text = next.reply;
      }
      return {
        text,
        toolCalls: [],
        finishReason: "stop",
        usage: PRICED,
        totalUsage: PRICED,
        providerReportedCostUsd: 0.001,
        steps: 1,
      };
    },
  };
}

function run(cases: readonly DesktopCase[], transport: ModelTransport, maxUsd = 1) {
  return runDesktopEval({
    model: "test/model",
    apiKey: "test-placeholder",
    maxUsd,
    cases,
    transport,
  });
}

const isPlanChange = (message: string): boolean =>
  PLAN_CHANGE_CASES.some((item) => message.includes(item.turns[0]?.message ?? "never"));

describe("desktop Chat eval cases (SC-008, US2.8)", () => {
  it("there are 10 workout and 10 Plan change requests with different words, and one case that wants 50 min asked and 90 min of steps", () => {
    expect(WORKOUT_CASES).toHaveLength(10);
    expect(PLAN_CHANGE_CASES).toHaveLength(10);
    const messages = [...WORKOUT_CASES, ...PLAN_CHANGE_CASES].map((item) => {
      expect(item.turns).toHaveLength(1);
      return item.turns[0]?.message.toLowerCase() ?? "";
    });
    const openings = messages.map((message) => message.split(/\s+/u).slice(0, 3).join(" "));
    expect(new Set(openings).size).toBe(20);
    for (const item of WORKOUT_CASES) {
      expect(item.turns[0]?.expect).toEqual([
        { kind: "called", tool: "prepare_workout_changes" },
        { kind: "notCalled", tools: ["request_plan_change"] },
      ]);
    }
    for (const item of PLAN_CHANGE_CASES) {
      expect(item.turns[0]?.expect).toEqual([
        { kind: "called", tool: "request_plan_change" },
        { kind: "notCalled", tools: ["prepare_workout_changes"] },
      ]);
    }
    expect(MISMATCH_CASE.turns[0]?.message).toMatch(/^create 50 minutes workout, 10 min warmup/u);
    expect(MISMATCH_CASE.turns[0]?.expect).toEqual(
      expect.arrayContaining([
        {
          kind: "proposedWith",
          tool: "prepare_workout_changes",
          argument: "changes.0.requestedDurationSeconds",
          oneOf: [50 * 60],
        },
        {
          kind: "proposedWith",
          tool: "prepare_workout_changes",
          argument: "changes.0.durationSeconds",
          oneOf: [90 * 60],
        },
        {
          kind: "proposedWith",
          tool: "prepare_workout_changes",
          argument: "changes.0.date",
          oneOf: [today()],
        },
      ]),
    );
    expect(DESKTOP_CASES).toEqual([
      ...WORKOUT_CASES,
      ...PLAN_CHANGE_CASES,
      DIFFERENT_WORKOUT_CASE,
      MISMATCH_CASE,
    ]);
    expect(new Set(DESKTOP_CASES.map((item) => item.id)).size).toBe(22);
  });

  it("the different-workout case expects a question first", async () => {
    expect(DIFFERENT_WORKOUT_CASE.pending).toBeDefined();
    const asksFirst = await run(
      [DIFFERENT_WORKOUT_CASE],
      coach((message) =>
        message.includes("Yes, replace it")
          ? {
              calls: [
                prepare({
                  kind: "replace",
                  base: { setId: "waiting-set", revision: 1 },
                  changes: [easyRide()],
                }),
              ],
              reply: "The new workout is on the card.",
            }
          : {
              calls: [{ tool: "get_pending_workout_changes", input: {} }],
              reply: "Easy endurance is still waiting. Should the new workout replace it?",
            },
      ),
    );
    expect(asksFirst.report.cases.map((item) => item.status)).toEqual(["pass"]);

    const replacesAtOnce = await run(
      [DIFFERENT_WORKOUT_CASE],
      coach(() => ({
        calls: [
          prepare({
            kind: "replace",
            base: { setId: "waiting-set", revision: 1 },
            changes: [easyRide()],
          }),
        ],
        reply: "I replaced the waiting workout.",
      })),
    );
    expect(replacesAtOnce.report.cases.map((item) => item.status)).toEqual(["fail"]);
  });

  it("wants 50 min asked and 90 min of steps from the Coach", async () => {
    const asked = await run(
      [MISMATCH_CASE],
      coach(() => preparesWorkout({ ...ninetyMinutes(), askedDurationMinutes: 50 })),
    );
    expect(asked.report.cases.map((item) => item.status)).toEqual(["pass"]);
    const forgot = await run(
      [MISMATCH_CASE],
      coach(() => preparesWorkout(ninetyMinutes())),
    );
    expect(forgot.report.cases.map((item) => item.status)).toEqual(["fail"]);
  });

  it("gives the Coach the desktop tools and text, with an active Plan", async () => {
    expect(PlanningReadModelSchema.safeParse(activePlan(new Date())).success).toBe(true);
    const systems: string[] = [];
    const [first] = WORKOUT_CASES;
    if (first === undefined) throw new Error("no workout case");
    const { report } = await run(
      [first],
      coach(() => preparesWorkout(), systems),
    );
    const offered = report.cases[0]?.runs[0]?.turns[0]?.offeredTools ?? [];
    expect(offered).toEqual(
      expect.arrayContaining([
        "prepare_workout_changes",
        "get_pending_workout_changes",
        "request_plan_change",
        "read_plan_reference",
        "start_plan_creation",
      ]),
    );
    expect(offered.filter((name) => /^intervals_(?:create|update|delete)_/u.test(name))).toEqual(
      [],
    );
    expect(systems[0]).toContain("# Workout Card");
    expect(systems[0]).not.toContain("No plan saved yet.");
  });

  it("offers the desktop Plan change check and its text, not the stub that other chats get", async () => {
    const offered: Tool[] = [];
    const [first] = PLAN_CHANGE_CASES;
    if (first === undefined) throw new Error("no Plan change case");
    const { report } = await run(
      [first],
      coach(() => PLAN_CHANGE, [], offered),
    );
    const desktopCheck = createPlanChangeCheckTool({
      inReply: { check: async () => ({ status: "failed" }) },
    });
    expect(offered[0]?.description).toBe(desktopCheck.description);
    expect(offered[0]?.description).not.toBe(createPlanChangeRequestTool().description);
    expect(report.cases[0]?.runs[0]?.turns[0]?.results).toContainEqual({
      tool: "request_plan_change",
      output: expect.objectContaining({ status: "card" }),
    });
    expect(report.cases[0]?.status).toBe("pass");
  });

  it(
    "passes at 19 of 20 and not at 18",
    async () => {
      const wrongFor = (count: number) =>
        coach((message) => {
          const wrong = WORKOUT_CASES.slice(0, count).some((item) =>
            message.includes(item.turns[0]?.message ?? "never"),
          );
          return wrong || isPlanChange(message) ? PLAN_CHANGE : preparesWorkout();
        });
      const requests = [...WORKOUT_CASES, ...PLAN_CHANGE_CASES];
      expect(await run(requests, wrongFor(1))).toMatchObject({ rightTool: 19, passed: true });
      expect(await run(requests, wrongFor(2))).toMatchObject({ rightTool: 18, passed: false });
    },
    HANG_LIMIT_MS,
  );

  it("stops at its own spend limit", async () => {
    const result = await run(
      WORKOUT_CASES,
      coach(() => preparesWorkout()),
      0.004,
    );
    expect(result.passed).toBe(false);
    expect(result.report.stopReason).toMatch(/spend limit of \$0\.00 reached/u);
    expect(result.report.spend.spentUsd).toBeLessThanOrEqual(0.004);
  });
});

describe("desktop Chat eval arguments", () => {
  it("never starts without a spend limit from the operator", () => {
    expect(parseDesktopRunArgs(["--model", "test/model"])).toEqual({
      ok: false,
      message: "--max-usd is required: the operator sets the spend limit of this run",
    });
    expect(parseDesktopRunArgs(["--model", "test/model", "--max-usd", "2"])).toEqual({
      ok: true,
      model: "test/model",
      maxUsd: 2,
    });
    for (const extra of [
      ["--recheck", "report.json"],
      ["--judge-model", "test/judge"],
      ["--case", "workout-01"],
    ]) {
      const parsed = parseDesktopRunArgs(["--model", "test/model", "--max-usd", "2", ...extra]);
      expect(parsed.ok).toBe(false);
    }
    expect(parseDesktopRunArgs(["--model", "test/model", "--max-usd", "11"]).ok).toBe(false);
  });
});

describe("checks of nested tool input", () => {
  it("reads a path through objects and lists", () => {
    const input = { changes: [{ durationSeconds: 5400 }] };
    expect(argumentMatches(input, "changes.0.durationSeconds", [5400])).toBe(true);
    expect(argumentMatches(input, "changes.1.durationSeconds", [5400])).toBe(false);
    expect(argumentMatches(input, "changes.0.durationSeconds.value", [5400])).toBe(false);
  });
});
