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
import {
  outcomeFor,
  plansPerFinding,
  runOn,
  withoutFinding,
  type Failure,
  type RunSummary,
} from "./athletes/athlete-run.js";
import {
  findingsTooOften,
  mostPlansIn,
  mostWithoutPlanIn,
  SHARE_RUN,
} from "./athletes/finding-rates.js";
import {
  differences,
  linesOf,
  listedFailures,
  listOf,
  MERGE_LIST_COMMAND,
  mergeSet,
  type MergeSet,
} from "./athletes/merge-list.js";
import { NAMED_ATHLETES } from "./athletes/named-athletes.js";
import { PROMISE_FINDINGS, WHAT_STILL_HIDES } from "./athletes/promise-findings.js";
import { sampleAthletes } from "./athletes/random-athletes.js";
import { saveAthletes, savedAthletes } from "./athletes/saved-athletes.js";
import { everyPromiseKept, sealedRun, seedFrom } from "./athletes/sealed-run.js";

const TIME_LIMIT_MS = 30_000;

const [FINDING] = PROMISE_FINDINGS;
const FAILURE: Failure = {
  checkId: FINDING.checkId,
  finding: FINDING.id,
  input: FINDING.example,
  violation: {
    place: { week: 3 },
    problem: "a made-up problem",
    measured: 2,
    expected: { atMost: 1 },
    unit: "days",
    source: { kind: "athlete-answer", answer: "a made-up answer" },
  },
};

let merged: MergeSet = new Map();
let athletes: readonly CreationBuildInput[] = [];
let summary: RunSummary;

beforeAll(() => {
  merged = mergeSet();
  athletes = [...merged.keys()];
  summary = runOn(athletes);
}, TIME_LIMIT_MS);

describe("the random athletes", () => {
  it.each<[string, () => readonly CreationBuildInput[]]>([
    ["the merge set", () => athletes],
    ["named athletes", () => NAMED_ATHLETES.map(({ input }) => input)],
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
  it("breaks exactly the promises on the list, and refuses a plan to the same athletes", () => {
    const changes = differences(listOf(summary, merged), listedFailures());
    const help = `If each change is meant, run ${MERGE_LIST_COMMAND} and explain it in the pull request`;
    expect(changes, help).toEqual([]);
  });

  it.each(PROMISE_CHECKS.map(({ id }) => id))("really checks %s on many athletes", (id) => {
    expect(summary.results.get(id)?.get("pass") ?? 0).toBeGreaterThanOrEqual(200);
  });

  it.each([
    ["day-minutes", 0],
    ["days-without-hard", 0],
    ["flexible-rides-fit", 0],
    ["usable-days", 0],
    ["start-as-chosen", 0],
    ["fitness-test-first", 0],
    ["hard-day-spacing", 769],
  ])("leaves %s undecided for no more athletes than today", (id, undecided) => {
    expect(summary.results.get(id)?.get("not-measurable") ?? 0).toBeLessThanOrEqual(undecided);
  });

  it.each(PROMISE_FINDINGS.map((finding) => [finding.id, finding] as const))(
    "%s is still true",
    (id, { example }) => {
      const outcome = outcomeFor(example);
      const found = outcome.kind === "scored" ? outcome.broken : [];
      expect([...new Set(found.map(({ finding }) => finding))]).toEqual([id]);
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

describe("the list of known failures", () => {
  const line = "random 7 | weekly-hours | week 3 | measured 2 days, expected at most 1 day | cause";

  it("names a finding for each failure", () => {
    expect(listedFailures().filter((each) => each.endsWith("NO FINDING"))).toEqual([]);
  });

  it("tells a new failure, a changed value and a failure that is gone apart", () => {
    const worse = line.replace("measured 2", "measured 3");
    const elsewhere = line.replace("week 3", "week 4");
    expect(differences([line], [line])).toEqual([]);
    expect(differences([worse], [line])).toEqual([`CHANGED ${worse}\n  listed as ${line}`]);
    expect(differences([line, elsewhere], [line])).toEqual([`NEW ${elsewhere}`]);
    expect(differences([], [line])).toEqual([`GONE ${line}`]);
  });

  it("counts two failures at one place as two", () => {
    const second = line.replace("measured 2", "measured 5");
    expect(differences([second, line], [line])).toEqual([
      `CHANGED ${second}\n  listed as ${line}`,
      `NEW ${line}`,
    ]);
    expect(differences([line], [line, second])).toEqual([`GONE ${second}`]);
  });

  it("shows an athlete without a plan, and the planner's reason", () => {
    const { input } = FAILURE;
    const listed = (reason: string) =>
      listOf(
        { ...runOn([]), failures: [FAILURE], withoutPlan: [{ input, reason }] },
        new Map([[input, "random 7"]]),
      );
    const [failure, ...rest] = listed("a made-up reason");
    expect(failure).toContain(FINDING.id);
    expect(rest).toEqual(["random 7 | no-plan | whole plan | a made-up reason"]);
    expect(differences(rest, [])).toEqual([`NEW ${rest[0]}`]);
    expect(differences(listed("another reason"), [failure, ...rest])).toEqual([
      `CHANGED random 7 | no-plan | whole plan | another reason\n  listed as ${rest[0]}`,
    ]);
  });

  it("shows a failure that no finding explains", () => {
    const unexplained = { ...FAILURE, finding: null };
    expect(linesOf([FAILURE, unexplained], new Map([[FAILURE.input, "random 7"]]))).toEqual([
      `random 7 | ${FINDING.checkId} | week 3 | measured 2 days, expected at most 1 day | ${FINDING.id}`,
      `random 7 | ${FINDING.checkId} | week 3 | measured 2 days, expected at most 1 day | NO FINDING`,
    ]);
    expect(withoutFinding([FAILURE, unexplained])).toEqual([unexplained]);
  });
});

describe("how often a finding may appear", () => {
  it("is close to its share, with room for chance", () => {
    expect([2_000, 8_000].map((count) => mostPlansIn(count, 3_000))).toEqual([60, 177]);
    expect(mostPlansIn(SHARE_RUN.athletes, 3_000)).toBe(3_380);
    expect([2_000, 8_000].map((count) => mostPlansIn(count, 0))).toEqual([2, 4]);
    expect([2_000, 8_000].map(mostWithoutPlanIn)).toEqual([18, 43]);
  });

  it.each([2_000, 8_000])("leaves the room that the text names, in %s athletes", (athletes) => {
    const room = (inShareRun: number, atMost: number) =>
      100 * (atMost / athletes - inShareRun / SHARE_RUN.athletes);
    const rooms = PROMISE_FINDINGS.map(({ plansInShareRun }) =>
      room(plansInShareRun, mostPlansIn(athletes, plansInShareRun)),
    ).sort((left, right) => right - left);
    const [one, two, all] = [1, 2, rooms.length].map((findings) =>
      rooms
        .slice(0, findings)
        .reduce((sum, each) => sum + each, 0)
        .toFixed(1),
    );
    const lost = room(SHARE_RUN.withoutPlan, mostWithoutPlanIn(athletes)).toFixed(1);
    expect(WHAT_STILL_HIDES).toContain(
      `${athletes.toLocaleString("en-US")} athletes: ${one} in 100 for one finding, ${two} over the two largest, ${all} at most, over all ${rooms.length}; ${lost} for lost plans`,
    );
  });

  it("is kept by today's planner, and one plan more is too often", () => {
    const { id, plansInShareRun } = FINDING;
    const found = plansPerFinding(summary.failures);
    const atMost = mostPlansIn(summary.athletes, plansInShareRun);
    expect(findingsTooOften(found, summary.athletes)).toEqual([]);
    expect(findingsTooOften(new Map([[id, atMost]]), summary.athletes)).toEqual([]);
    expect(findingsTooOften(new Map([[id, atMost + 1]]), summary.athletes)).toEqual([
      { finding: id, plans: atMost + 1, atMost },
    ]);
  });

  it("counts a plan once, however many of its weeks fail", () => {
    const elsewhere = { ...FAILURE, input: { ...FAILURE.input } };
    const counted = plansPerFinding([FAILURE, FAILURE, elsewhere, { ...FAILURE, finding: null }]);
    expect([...counted]).toEqual([[FINDING.id, 2]]);
  });
});

describe("the random sample", () => {
  it("has the same mix in a long run as in a short one", () => {
    const long = sampleAthletes(7, 2_003);
    expect(long).toHaveLength(2_003);
    expect(long.slice(0, 3)).toEqual(sampleAthletes(7, 3));
    expect(long.slice(2_000)).toEqual(sampleAthletes(7 + 1_000_003, 3));
  });
});

describe("the saved athletes", () => {
  it("come back as they were saved, once each", () => {
    const folder = mkdtempSync(join(tmpdir(), "saved-athletes-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const [input] = athletes;
    const failure = (checkId: string) => ({ checkId, input });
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
      failures: inputs.flatMap((input) => [
        { ...FAILURE, input },
        { ...FAILURE, input, checkId: "weekly-hours", finding: null },
      ]),
      withoutPlan: [{ input: inputs[0], reason: "a made-up reason" }],
    }));
    expect(run).toEqual({
      kind: "done",
      athletes: 20,
      withoutPlan: 1,
      brokenPromisesByCheck: { "weekly-hours": 20 },
      plansPerFinding: { [FINDING.id]: 20 },
      tooOften: [
        { finding: FINDING.id, plans: 20, atMost: mostPlansIn(20, FINDING.plansInShareRun) },
      ],
    });
    const crash = sealedRun(secret, 20, () => {
      throw new Error(`failed on seed ${secret}`);
    });
    expect(crash).toEqual({ kind: "crashed" });
    expect([run, crash].map(everyPromiseKept)).toEqual([false, false]);
  });

  it("pass only when they were really checked and broke nothing", () => {
    const checked = sealedRun("first made-up seed", 50);
    expect(checked).toMatchObject({
      kind: "done",
      athletes: 50,
      withoutPlan: 0,
      brokenPromisesByCheck: {},
      tooOften: [],
    });
    expect(everyPromiseKept(checked)).toBe(true);
    const tooOften = [{ finding: "a finding", plans: 9, atMost: 8 }];
    expect(checked.kind === "done" && everyPromiseKept({ ...checked, tooOften })).toBe(false);
    expect(everyPromiseKept(sealedRun(undefined))).toBe(false);
    expect(everyPromiseKept(sealedRun("first made-up seed", 0))).toBe(false);
  });

  it("fail when athletes get no plan to check", () => {
    const passes = (lost: number) =>
      everyPromiseKept(
        sealedRun("first made-up seed", 100, (inputs) => ({
          ...runOn([]),
          athletes: inputs.length,
          withoutPlan: inputs.slice(0, lost).map((input) => ({ input, reason: "a reason" })),
        })),
      );
    const most = mostWithoutPlanIn(100);
    expect([0, most, most + 1, 100].map(passes)).toEqual([true, true, false, false]);
  });
});
