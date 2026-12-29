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
  LOST_PLANS,
  mostPlansIn,
  mostWithoutPlanIn,
  SHARE_RUN,
  tooOftenIn,
} from "./athletes/finding-rates.js";
import {
  differences,
  linesOf,
  listedFailures,
  listOf,
  MERGE_LIST_COMMAND,
  mergeSet,
  rewrittenList,
  type MergeSet,
} from "./athletes/merge-list.js";
import { NAMED_ATHLETES } from "./athletes/named-athletes.js";
import { NO_PLAN_FINDINGS, RIGHTLY_REFUSED, whyNoPlan } from "./athletes/no-plan-findings.js";
import { athleteWith, PROMISE_FINDINGS, WHAT_STILL_HIDES } from "./athletes/promise-findings.js";
import { sampleAthletes } from "./athletes/random-athletes.js";
import { saveAthletes, savedAthletes } from "./athletes/saved-athletes.js";
import { everyPromiseKept, sealedRun, seedFrom } from "./athletes/sealed-run.js";
import { HANG_LIMIT_MS } from "./hang-limit.js";

const [FINDING] = PROMISE_FINDINGS;
const RANDOM_ATHLETES = 2_000;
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
  summary = runOn(athletes, PROMISE_CHECKS);
}, HANG_LIMIT_MS);

const madeUp = (found: Partial<RunSummary>): RunSummary => ({ ...runOn([]), ...found });

describe("the random athletes", () => {
  it("are all in the merge set, also the last ones", () => {
    const names = [...merged.values()].filter((name) => name.startsWith("random "));
    expect(names).toHaveLength(RANDOM_ATHLETES);
    expect(names.at(-1)).toBe(`random ${RANDOM_ATHLETES}`);
  });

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
      const help = `If the planner no longer has this fault, delete ${id} from promise-findings.ts and run ${MERGE_LIST_COMMAND}`;
      expect([...new Set(found.map(({ finding }) => finding))], help).toEqual([id]);
    },
  );

  it.each(NO_PLAN_FINDINGS.map(({ id, example }) => [id, example] as const))(
    "%s is still true",
    (id, example) => {
      const help = `If this athlete gets a plan now, delete ${id} from no-plan-findings.ts and run ${MERGE_LIST_COMMAND}`;
      expect(outcomeFor(example).kind, help).toBe("no-plan");
      expect(whyNoPlan(example)).toBe(id);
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

  const blockedTuesdays = (rules: CreationBuildInput["limits"]["rules"] = []) =>
    athleteWith({
      goal: { kind: "event", name: "Synthetic Gran Fondo", date: "1999-01-31" },
      week: {
        mode: "fixed",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        usableWeekdays: [2],
        baseline: "regular",
      },
      limits: { rules: [{ kind: "weekday-unavailable", day: 2 }, ...rules] },
    });

  it("says why each athlete has no plan", () => {
    const eventDayOff = { kind: "weekday-unavailable", day: 7 } as const;
    const nothingOpen = blockedTuesdays([eventDayOff]);
    expect(outcomeFor(nothingOpen).kind).toBe("no-plan");
    expect(whyNoPlan(nothingOpen)).toBe(RIGHTLY_REFUSED);
    expect(whyNoPlan(blockedTuesdays())).toBe("no-plan-although-the-event-has-a-day");
    expect(whyNoPlan(FINDING.example)).toBeNull();
  });

  it("shows an athlete without a plan, and the planner's reason", () => {
    const input = blockedTuesdays([{ kind: "weekday-unavailable", day: 7 }]);
    const listed = (reason: string) =>
      listOf(
        madeUp({ failures: [FAILURE], withoutPlan: [{ input, reason }] }),
        new Map([
          [FAILURE.input, "random 6"],
          [input, "random 7"],
        ]),
      );
    const [failure, ...rest] = listed("a made-up reason");
    expect(failure).toContain(FINDING.id);
    expect(rest).toEqual([
      `random 7 | no-plan | whole plan | a made-up reason | ${RIGHTLY_REFUSED}`,
    ]);
    expect(differences(rest, [])).toEqual([`NEW ${rest[0]}`]);
    expect(differences(listed("another reason"), [failure, ...rest])).toEqual([
      `CHANGED random 7 | no-plan | whole plan | another reason | ${RIGHTLY_REFUSED}\n  listed as ${rest[0]}`,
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

describe("the command that rewrites the list", () => {
  const people = new Map([[FAILURE.input, "random 7"]]);
  const rewrite = (found: Partial<RunSummary>, listed: readonly string[] = []) => {
    const written: string[] = [];
    const { isRefused, report } = rewrittenList(madeUp(found), people, listed, (lines) => {
      written.push(...lines);
    });
    return { isRefused, report: report.join("\n"), written };
  };
  const lost = (count: number) =>
    Array.from({ length: count }, () => ({ input: FAILURE.input, reason: "a reason" }));

  it("writes the list and shows what changed", () => {
    const [known] = linesOf([FAILURE], people);
    const { isRefused, report, written } = rewrite({ athletes: 1, failures: [FAILURE] });
    expect([isRefused, written]).toEqual([false, [known]]);
    expect(report).toContain(`NEW ${known}`);
    expect(rewrite({ athletes: 1, failures: [FAILURE] }, [known])).toEqual({
      isRefused: false,
      report: "The list is up to date.",
      written: [],
    });
  });

  it("writes nothing when a failure has no finding, and says what to change", () => {
    const { isRefused, report, written } = rewrite({
      athletes: 1,
      failures: [FAILURE, { ...FAILURE, finding: null }],
    });
    expect([isRefused, written]).toEqual([true, []]);
    expect(report).toContain("1 lines have no known finding");
    expect(report).toContain("PLANNER_ constants in easier-week-causes.ts");
    expect(report).toContain("Nothing was written.");
  });

  it("writes nothing when an athlete with a day to train gets no plan", () => {
    const { isRefused, written } = rewrite({ athletes: 100, withoutPlan: lost(1) });
    expect([isRefused, written]).toEqual([true, []]);
  });

  it("writes nothing when more than 1 in 100 athletes get no plan", () => {
    const input = NO_PLAN_FINDINGS[0].example;
    const withLost = (count: number) =>
      rewrite({ athletes: 200, withoutPlan: lost(count).map((each) => ({ ...each, input })) });
    expect([withLost(2), withLost(3)].map(({ isRefused }) => isRefused)).toEqual([false, true]);
    expect(withLost(3).report).toContain("3 of 200 athletes get no plan");
    expect(withLost(3).written).toEqual([]);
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
      `${athletes.toLocaleString("en-US")} athletes: ${one} in 100 for one finding, at most ${two} over the two largest and ${all} over all ${rooms.length}; ${lost} for lost plans`,
    );
  });

  it("names the increases that 1 run in 100 does not see", () => {
    const chanceOfAtMost = (most: number, among: number, share: number) => {
      let logChance = among * Math.log1p(-share);
      let covered = Math.exp(logChance);
      for (let count = 1; count <= most; count += 1) {
        logChance += Math.log(((among - count + 1) / count) * (share / (1 - share)));
        covered += Math.exp(logChance);
      }
      return covered;
    };
    const unseen = (athletes: number, inShareRun: number) => {
      const today = inShareRun / SHARE_RUN.athletes;
      let [low, high] = [0, 0.2];
      while (high - low > 1e-7) {
        const middle = (low + high) / 2;
        const isSeen =
          chanceOfAtMost(mostPlansIn(athletes, inShareRun), athletes, today + middle) < 0.01;
        [low, high] = isSeen ? [low, middle] : [middle, high];
      }
      return 100 * low;
    };
    const largest = Math.max(...PROMISE_FINDINGS.map(({ plansInShareRun }) => plansInShareRun));
    const [few, many] = [2_000, 8_000].map((count) => unseen(count, largest).toFixed(1));
    const [fewLost, manyLost] = [2_000, 8_000].map((count) =>
      unseen(count, SHARE_RUN.withoutPlan).toFixed(2),
    );
    expect(WHAT_STILL_HIDES).toContain(
      `up by ${few} in 100 plans at 2,000 athletes or ${many} at 8,000, or lost plans by ${fewLost} or ${manyLost}.`,
    );
  });

  it("names the share of plans that have a finding today", () => {
    const random = summary.failures
      .map(({ input }) => input)
      .filter((input) => merged.get(input)?.startsWith("random "));
    const share = Math.round((100 * new Set(random).size) / 2_000);
    expect(WHAT_STILL_HIDES).toContain(`About ${share} in 100 plans have a finding today.`);
  });

  it("is kept by today's planner, and one plan more is too often", () => {
    const { id, plansInShareRun } = FINDING;
    const found = (plans: number) =>
      tooOftenIn(
        madeUp({
          athletes: 100,
          failures: Array.from({ length: plans }, () => ({
            ...FAILURE,
            input: { ...FAILURE.input },
          })),
        }),
      );
    const atMost = mostPlansIn(100, plansInShareRun);
    expect(tooOftenIn(summary)).toEqual([]);
    expect(found(atMost)).toEqual([]);
    expect(found(atMost + 1)).toEqual([{ finding: id, plans: atMost + 1, atMost }]);
  });

  it("holds for lost plans too, with the limit in the result", () => {
    const { input } = FAILURE;
    const atMost = mostWithoutPlanIn(100);
    const lost = (plans: number) =>
      tooOftenIn(
        madeUp({
          athletes: 100,
          withoutPlan: Array.from({ length: plans }, () => ({ input, reason: "a reason" })),
        }),
      );
    expect(lost(atMost)).toEqual([]);
    expect(lost(atMost + 1)).toEqual([{ finding: LOST_PLANS, plans: atMost + 1, atMost }]);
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
    HANG_LIMIT_MS,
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

  it("report the names of broken promises and what is too often, never the seed or an athlete", () => {
    const secret = "first made-up seed";
    const [, OTHER] = PROMISE_FINDINGS;
    const run = sealedRun(secret, 20, (inputs) =>
      madeUp({
        athletes: inputs.length,
        failures: [
          ...inputs.flatMap((input) => [
            { ...FAILURE, input },
            { ...FAILURE, input, checkId: "weekly-hours", finding: null },
          ]),
          { ...FAILURE, input: inputs[0], finding: OTHER.id },
        ],
        withoutPlan: [{ input: inputs[0], reason: "a made-up reason" }],
      }),
    );
    expect(run).toEqual({
      kind: "done",
      athletes: 20,
      brokenWithoutFinding: ["weekly-hours"],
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
    expect(checked).toEqual({
      kind: "done",
      athletes: 50,
      brokenWithoutFinding: [],
      tooOften: [],
    });
    expect(everyPromiseKept(checked)).toBe(true);
    const tooOften = [{ finding: "a finding", plans: 9, atMost: 8 }];
    const brokenWithoutFinding = ["weekly-hours"];
    for (const worse of [{ tooOften }, { brokenWithoutFinding }])
      expect(checked.kind === "done" && everyPromiseKept({ ...checked, ...worse })).toBe(false);
    expect(everyPromiseKept(sealedRun(undefined))).toBe(false);
    expect(everyPromiseKept(sealedRun("first made-up seed", 0))).toBe(false);
  });

  it("fail when athletes get no plan to check, and name the limit", () => {
    const runWithout = (lost: number) =>
      sealedRun("first made-up seed", 100, (inputs) =>
        madeUp({
          athletes: inputs.length,
          withoutPlan: inputs.slice(0, lost).map((input) => ({ input, reason: "a reason" })),
        }),
      );
    const most = mostWithoutPlanIn(100);
    const passes = [0, most, most + 1, 100].map((lost) => everyPromiseKept(runWithout(lost)));
    expect(passes).toEqual([true, true, false, false]);
    expect(runWithout(most + 1)).toMatchObject({
      tooOften: [{ finding: LOST_PLANS, plans: most + 1, atMost: most }],
    });
  });
});
