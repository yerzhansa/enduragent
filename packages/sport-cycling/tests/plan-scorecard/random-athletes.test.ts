import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it, onTestFinished } from "vitest";
import {
  PlanCreationInputGoalSchema,
  PlanCreationLimitsSchema,
  PlanCreationOverridesSchema,
  PlanCreationWeekSchema,
} from "../../../coach-contract/src/plan-creation-input.js";
import type { CreationBuildInput } from "../../src/creation-build-input.js";
import { daysFrom } from "../../src/plan-scorecard/civil-date.js";
import { PROMISE_CHECKS } from "../../src/plan-scorecard/promises/index.js";
import { outcomeFor, runOn, type RunSummary } from "./athletes/athlete-run.js";
import { NAMED_ATHLETES } from "./athletes/named-athletes.js";
import { PROMISE_FINDINGS } from "./athletes/promise-findings.js";
import { sampleAthletes } from "./athletes/random-athletes.js";
import { saveAthletes, savedAthletes } from "./athletes/saved-athletes.js";
import { everyPromiseKept, sealedRun, seedFrom } from "./athletes/sealed-run.js";

const MERGE_SEED = 20261228;
const MERGE_ATHLETES = 2000;
const TIME_LIMIT_MS = 30_000;

let athletes: readonly CreationBuildInput[] = [];
let summary: RunSummary;

beforeAll(() => {
  athletes = sampleAthletes(MERGE_SEED, MERGE_ATHLETES);
  summary = runOn(athletes);
}, TIME_LIMIT_MS);

function unexplained(input: CreationBuildInput) {
  const outcome = outcomeFor(input);
  if (outcome.kind === "no-plan") throw new Error("The builder gave no plan.");
  return outcome.broken.filter(({ finding }) => finding === null);
}

describe("the random athletes", () => {
  it.each<[string, () => readonly CreationBuildInput[]]>([
    ["random athletes", () => athletes],
    ["named athletes", () => NAMED_ATHLETES.map(({ input }) => input)],
    ["examples of findings", () => PROMISE_FINDINGS.map(({ example }) => example)],
    ["saved athletes", () => savedAthletes().map(({ input }) => input)],
  ])("give only answers the app accepts: %s", (_name, inputsOf) => {
    const inputs = inputsOf();
    expect(inputs.length).toBeGreaterThan(0);
    for (const { goal, week, limits, overrides, today } of inputs) {
      const typedGoal =
        goal.kind === "event" ? { kind: "event-manual", name: goal.name, date: goal.date } : goal;
      const typedWeek = { ...week, source: { kind: "athlete" } };
      expect(PlanCreationInputGoalSchema.safeParse(typedGoal).error).toBeUndefined();
      expect(PlanCreationWeekSchema.safeParse(typedWeek).error).toBeUndefined();
      expect(PlanCreationLimitsSchema.safeParse(limits).error).toBeUndefined();
      expect(PlanCreationOverridesSchema.safeParse(overrides).error).toBeUndefined();
      const { start = today } = overrides;
      const latest = goal.kind === "event" ? goal.date : start;
      expect(today <= start && start <= latest, `a start on ${start}, made on ${today}`).toBe(true);
    }
  });

  const daysToEvent = ({ goal, today }: CreationBuildInput) =>
    goal.kind === "event" ? daysFrom(today, goal.date) : null;
  const rideDays = ({ week }: CreationBuildInput) =>
    week.mode === "fixed" ? week.usableWeekdays.length : null;
  const hasRule = (kind: string) => (input: CreationBuildInput) =>
    input.limits.rules.some((rule) => rule.kind === kind);

  it.each<[string, (input: CreationBuildInput) => boolean]>([
    ["3 hours a week", ({ week }) => week.weeklyHoursLimit === 3],
    ["under 3 hours a week", ({ week }) => week.weeklyHoursLimit < 3],
    ["20 hours a week or more", ({ week }) => week.weeklyHoursLimit >= 20],
    ["an event within 2 weeks", (input) => (daysToEvent(input) ?? 99) <= 14],
    ["an event more than 24 weeks away", (input) => (daysToEvent(input) ?? 0) > 168],
    ["one ride day", (input) => rideDays(input) === 1],
    ["two ride days", (input) => rideDays(input) === 2],
    ["seven ride days", (input) => rideDays(input) === 7],
    ["a flexible week", ({ week }) => week.mode === "flexible"],
    ["a plan of 24 weeks", ({ goal }) => goal.kind === "focus" && goal.weeks === 24],
    ["a rider starting again", ({ week }) => week.baseline === "starting-again"],
    ["no known FTP", ({ ftp }) => ftp === null],
    ["a fitness test first", ({ overrides }) => overrides.ftp?.kind === "test-first"],
    ["one hard session a week", ({ overrides }) => overrides.maxHardSessionsPerWeek === 1],
    ["a chosen start", ({ overrides }) => overrides.start !== undefined],
    ["five limit rules or more", ({ limits }) => limits.rules.length >= 5],
    ["a weekday limit", hasRule("weekday-duration")],
    ["a blocked weekday", hasRule("weekday-unavailable")],
    ["a weekday without hard rides", hasRule("hard-weekday")],
    ["a group ride", hasRule("fixed-ride")],
    ["time off", hasRule("time-off")],
    ["a limit on one date", hasRule("date-duration")],
    ["dates without training", hasRule("no-training")],
    ["dates without hard rides", hasRule("no-hard-training")],
    ["a longest duration", hasRule("max-duration")],
  ])("include %s", (_name, matches) => {
    expect(athletes.filter(matches).length).toBeGreaterThanOrEqual(5);
  });
});

describe("today's planner against the promises", () => {
  it("breaks no promise beyond the known findings", () => {
    expect(summary.unexplained.map(({ text }) => text)).toEqual([]);
    expect(summary.withoutPlan).toBeLessThan(MERGE_ATHLETES * 0.01);
  });

  it.each(PROMISE_CHECKS.map(({ id }) => id))("really checks %s on many athletes", (id) => {
    expect(summary.results.get(id)?.get("pass") ?? 0).toBeGreaterThanOrEqual(200);
  });

  it.each([
    ["day-minutes", 0],
    ["days-without-hard", 0],
    ["flexible-rides-fit", 0],
    ["usable-days", 0],
    ["hard-day-spacing", 768],
  ])("leaves %s undecided for no more athletes than today", (id, undecided) => {
    expect(summary.results.get(id)?.get("not-measurable") ?? 0).toBeLessThanOrEqual(undecided);
  });

  it.each(PROMISE_FINDINGS.map((finding) => [finding.id, finding] as const))(
    "%s touches no more plans than when it was found",
    (id, { atMostPlans }) => {
      expect(summary.plansPerFinding.get(id) ?? 0).toBeLessThanOrEqual(atMostPlans);
    },
  );

  it.each(PROMISE_FINDINGS.map((finding) => [finding.id, finding] as const))(
    "%s is still true",
    (id, { example }) => {
      const outcome = outcomeFor(example);
      const found = outcome.kind === "scored" ? outcome.broken : [];
      expect([...new Set(found.map(({ finding }) => finding?.id))]).toEqual([id]);
    },
  );
});

describe("the named athletes", () => {
  it.each(NAMED_ATHLETES.map(({ name, input, known }) => [name, input, known] as const))(
    "%s gets a plan that keeps every promise",
    (_name, input, known) => {
      expect(outcomeFor(input, known)).toMatchObject({ kind: "scored", broken: [] });
    },
  );
});

describe("the saved athletes", () => {
  it("break no promise beyond the known findings", () => {
    for (const { file, input } of savedAthletes()) expect(unexplained(input), file).toEqual([]);
  });

  it("come back as they were saved, once each", () => {
    const folder = mkdtempSync(join(tmpdir(), "saved-athletes-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const [input] = athletes;
    const failure = (checkId: string) => ({ checkId, text: "", input });
    const files = saveAthletes([failure("weekly-hours"), failure("longest-ride")], folder);
    expect(files).toEqual([expect.stringMatching(/weekly-hours-[0-9a-f]{12}\.json$/u)]);
    expect(savedAthletes(folder).map((saved) => saved.input)).toEqual([input]);
  });
});

describe("the sealed athletes", () => {
  it(
    "keep every promise",
    (context) => {
      const run = sealedRun(process.env.PLAN_EVAL_SEALED_SEED);
      if (run.kind === "skipped") {
        console.info(run.note);
        context.skip(run.note);
      }
      expect(everyPromiseKept(run), JSON.stringify(run)).toBe(true);
    },
    TIME_LIMIT_MS,
  );

  it("are skipped, and say so, without a seed", () => {
    for (const secret of [undefined, "", "  "])
      expect(sealedRun(secret)).toMatchObject({
        kind: "skipped",
        note: expect.stringContaining("not checked"),
      });
  });

  it("depend on the seed, and are always the same for one seed", () => {
    expect(seedFrom("first made-up seed")).toBe(seedFrom("first made-up seed"));
    expect(seedFrom("first made-up seed")).not.toBe(seedFrom("second made-up seed"));
  });

  it("report counts only, never the seed or an athlete", () => {
    const secret = "first made-up seed";
    const run = sealedRun(secret, 20, (inputs) => ({
      ...runOn([]),
      athletes: inputs.length,
      unexplained: inputs.map((input) => ({ checkId: "weekly-hours", text: "secret", input })),
    }));
    expect(run).toEqual({
      kind: "done",
      athletes: 20,
      withoutPlan: 0,
      brokenPromisesByCheck: { "weekly-hours": 20 },
    });
    const crash = sealedRun(secret, 20, () => {
      throw new Error(`failed on seed ${secret}`);
    });
    expect(crash).toEqual({ kind: "crashed" });
    expect([run, crash].map(everyPromiseKept)).toEqual([false, false]);
  });

  it("pass only when they were really checked and broke nothing", () => {
    const checked = sealedRun("first made-up seed", 50);
    expect(checked).toEqual({
      kind: "done",
      athletes: 50,
      withoutPlan: 0,
      brokenPromisesByCheck: {},
    });
    expect(everyPromiseKept(checked)).toBe(true);
    expect(everyPromiseKept(sealedRun(undefined))).toBe(false);
    expect(everyPromiseKept(sealedRun("first made-up seed", 0))).toBe(false);
  });

  it("fail when athletes get no plan to check", () => {
    const passes = (withoutPlan: number) =>
      everyPromiseKept(
        sealedRun("first made-up seed", 100, (inputs) => ({
          ...runOn([]),
          athletes: inputs.length,
          withoutPlan,
        })),
      );
    expect([0, 2, 3, 100].map(passes)).toEqual([true, true, false, false]);
  });
});
