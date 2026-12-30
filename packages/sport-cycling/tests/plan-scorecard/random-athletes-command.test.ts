import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as AthleteRun from "./athletes/athlete-run.js";
import { runOn, type Failure, type RunSummary } from "./athletes/athlete-run.js";
import { mostPlansIn, mostWithoutPlanIn } from "./athletes/finding-rates.js";
import { PROMISE_FINDINGS } from "./athletes/promise-findings.js";
import type { sampleAthletes } from "./athletes/random-athletes.js";
import { HANG_LIMIT_MS } from "./hang-limit.js";

type Athletes = ReturnType<typeof sampleAthletes>;

const COUNT = 60;
const [FINDING] = PROMISE_FINDINGS;
const MOST_WITH_THE_FINDING = mostPlansIn(COUNT, FINDING.plansInShareRun);
const MOST_WITHOUT_PLAN = mostWithoutPlanIn(COUNT);

const failuresOf = (inputs: Athletes, finding: string | null): Failure[] =>
  inputs.map((input) => ({
    checkId: FINDING.checkId,
    finding,
    input,
    violation: {
      place: { week: 3 },
      problem: "a made-up problem",
      measured: 2,
      expected: { atMost: 1 },
      unit: "days",
      source: { kind: "athlete-answer", answer: "a made-up answer" },
    },
  }));

const without = (inputs: Athletes) =>
  inputs.map((input) => ({ input, reason: "a made-up reason" }));

const tooManyWithTheFinding = (inputs: Athletes): Partial<RunSummary> => ({
  failures: failuresOf(inputs.slice(1, MOST_WITH_THE_FINDING + 2), FINDING.id),
});
const tooManyWithoutPlan = (inputs: Athletes): Partial<RunSummary> => ({
  withoutPlan: without(inputs.slice(1, MOST_WITHOUT_PLAN + 2)),
});

const { argv, exitCode } = process;
const saveAthletes = vi.fn(() => ["a made-up file"]);

async function exitCodeAfter(run: (inputs: Athletes) => RunSummary): Promise<number> {
  vi.doMock("./athletes/athlete-run.js", async (original) => ({
    ...(await original<typeof AthleteRun>()),
    runOn: run,
  }));
  await import("./athletes/random-athletes-command.js");
  return Number(process.exitCode ?? 0);
}

describe("the exit code of the random command", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock("./athletes/saved-athletes.js", () => ({ saveAthletes }));
    saveAthletes.mockClear();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    process.argv = [...argv.slice(0, 2), "--seed", "7", "--count", String(COUNT)];
    process.exitCode = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock("./athletes/athlete-run.js");
    vi.doUnmock("./athletes/saved-athletes.js");
    process.argv = argv;
    process.exitCode = exitCode;
  });

  it(
    "is 0 for today's planner",
    async () => {
      expect(await exitCodeAfter(runOn)).toBe(0);
      expect(console.log).toHaveBeenCalledWith("Seed: 7");
      expect(saveAthletes).not.toHaveBeenCalled();
    },
    HANG_LIMIT_MS,
  );

  it("is 0 when every limit is just reached", async () => {
    const code = await exitCodeAfter((inputs) => ({
      ...runOn([]),
      athletes: inputs.length,
      failures: failuresOf(inputs.slice(0, MOST_WITH_THE_FINDING), FINDING.id),
      withoutPlan: without(inputs.slice(0, MOST_WITHOUT_PLAN)),
    }));
    expect(code).toBe(0);
  });

  it.each<[string, (inputs: Athletes) => Partial<RunSummary>]>([
    [
      "a failure that no finding explains",
      (inputs) => ({ failures: failuresOf(inputs.slice(0, 1), null) }),
    ],
    ["a finding that appears too often", tooManyWithTheFinding],
    ["too many athletes without a plan", tooManyWithoutPlan],
  ])("is 1 for %s", async (_name, found) => {
    const code = await exitCodeAfter((inputs) => ({
      ...runOn([]),
      athletes: inputs.length,
      ...found(inputs),
    }));
    expect(code).toBe(1);
  });

  it.each<[string, (inputs: Athletes) => Partial<RunSummary>]>([
    [FINDING.id, tooManyWithTheFinding],
    ["no-plan", tooManyWithoutPlan],
  ])("prints three example athletes when %s is too often", async (name, found) => {
    let answers = "";
    await exitCodeAfter((inputs) => {
      answers = JSON.stringify(inputs[1]);
      return { ...runOn([]), athletes: inputs.length, ...found(inputs) };
    });
    const printed = vi.mocked(console.log).mock.calls.map(([line]) => String(line));
    const lines = printed.find((each) => each.startsWith(`TOO OFTEN ${name}: `))?.split("\n") ?? [];
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe(`  example: athlete 2, ${answers}`);
  });
});
