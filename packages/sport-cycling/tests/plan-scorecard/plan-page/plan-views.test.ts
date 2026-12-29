import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import { loadOf } from "../../../src/plan-scorecard/intensity.js";
import type { PlanSession } from "../../../src/plan-scorecard/plan.js";
import { sum } from "../../../src/plan-scorecard/quality/amounts.js";
import { weeksNotCopied } from "../../../src/plan-scorecard/quality/weeks-not-copied.js";
import type { DisputedCheck, Violation } from "../../../src/plan-scorecard/result.js";
import { PLAN_CHECKS, scorePlan } from "../../../src/plan-scorecard/scorecard.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { plansForNamedAthletes, plansForRandomAthletes } from "../athletes/todays-plans.js";
import { HANG_LIMIT_MS } from "../hang-limit.js";
import { KNOWN_BREAKS } from "../plans/known-breaks.js";
import { PLAN_A } from "../plans/plan-a.js";
import { PLAN_B } from "../plans/plan-b.js";
import { PLAN_C } from "../plans/plan-c.js";
import { QUALITY_DISPUTES } from "../plans/quality-disputes.js";
import {
  at,
  easyRide,
  effort,
  eventRide,
  keyRide,
  PLAN_START,
  SATURDAY,
  sessionOf,
  sets,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  writtenPlan,
  type WrittenPlan,
  type WrittenRide,
} from "../plans/written-plan.js";
import { athleteText } from "./athlete-text.js";
import { copiedWeeksIn } from "./copied-weeks.js";
import { loadPerBandOf } from "./load-bands.js";
import { ONE_PROBLEM, planResultsOf, type PlanResults } from "./rule-view.js";
import { weekViewsOf, type WeekView } from "./week-view.js";

const SEED = 20261229;
const RANDOM_ATHLETES = 200;
const AROUND = { warmUp: 15, coolDown: 10 };

const intervals = (count: number, percent = 110) =>
  keyRide(TUESDAY, "Intervals", sets(count, [effort(5, at(percent))], 3), AROUND);

const loading = (count: number, long = 150) => ({
  rides: [intervals(count), easyRide(THURSDAY, 80), easyRide(SUNDAY, long)],
});

const EASIER = { rides: [easyRide(THURSDAY, 60), easyRide(SUNDAY, 80)] };

const planOf = (
  weeks: readonly { readonly rides: readonly WrittenRide[] }[],
  answers: Partial<AthleteCard> = {},
): WrittenPlan => ({
  plan: writtenPlan("A plan for a test", weeks),
  athlete: { ...PLAN_C.athlete, longestRideMinutes: 300, weeklyMinutesLimit: 900, ...answers },
});

const viewsOf = (written: WrittenPlan) =>
  weekViewsOf(written, weeksNotCopied.run(written.plan, written.athlete, PROVISIONAL_THRESHOLDS));

const resultsOf = ({ plan, athlete }: WrittenPlan, disputes: readonly DisputedCheck[] = []) =>
  planResultsOf(scorePlan(plan, athlete, PROVISIONAL_THRESHOLDS, disputes));

describe("which weeks are copies of which", () => {
  it("names every earlier week of Plan C, where all weeks are the same", () => {
    const earlier = (week: number) => Array.from({ length: week - 1 }, (_, index) => index + 1);
    expect(viewsOf(PLAN_C).map(({ copied }) => copied?.copies ?? [])).toEqual(
      PLAN_C.plan.weeks.map(({ number }) => earlier(number)),
    );
  });

  it("keeps a copy in the same block apart from key sessions that return in a later block", () => {
    const written = planOf([loading(4), loading(6, 170), loading(6, 170), EASIER, loading(6, 200)]);
    expect(viewsOf(written).map(({ copied }) => copied)).toEqual([
      null,
      null,
      { copies: [2], repeats: [] },
      null,
      { copies: [], repeats: [2, 3] },
    ]);
  });

  it(
    "reads each message of today's plans for the named and 200 random athletes",
    () => {
      const plans = [
        ...plansForNamedAthletes().map(([, written]) => written),
        ...plansForRandomAthletes(SEED, RANDOM_ATHLETES),
      ];
      for (const { plan, athlete } of plans) {
        const outcome = weeksNotCopied.run(plan, athlete, PROVISIONAL_THRESHOLDS);
        const named = outcome.result === "fail" ? outcome.violations.length : 0;
        expect(copiedWeeksIn(outcome).size).toBe(named);
      }
    },
    HANG_LIMIT_MS,
  );

  it.each([
    ["other words", "the week is like week 1", 1],
    ["a week too few", "the week copies week 1", 2],
  ])("stops at a message with %s", (_name, problem, measured) => {
    const violation: Violation = {
      place: { week: 2 },
      problem,
      measured,
      expected: { atMost: 0 },
      unit: "weeks",
      source: { kind: "researcher-draft", reason: "a test" },
    };
    const outcome = { result: "fail", measures: {}, violations: [violation] } as const;
    expect(() => copiedWeeksIn(outcome)).toThrow(problem);
  });
});

describe("the load of a week", () => {
  const session = (ride: WrittenRide): PlanSession => sessionOf(ride, 1, PLAN_START);
  const shareOf = (ride: WrittenRide) => {
    const parts = loadPerBandOf(session(ride));
    const { load } = loadOf(session(ride), PROVISIONAL_THRESHOLDS);
    return Object.values(parts).map((part) => Number((part / load).toFixed(3)));
  };

  it("is divided over easy, moderate and hard by minutes times power squared", () => {
    expect(shareOf(easyRide(TUESDAY, 60))).toEqual([1, 0, 0, 0]);
    const mixed = keyRide(
      TUESDAY,
      "Mixed",
      [effort(10, at(105)), effort(20, at(106)), effort(5, { kind: "all-out" })],
      { warmUp: 10, coolDown: 5 },
    );
    expect(shareOf(mixed)).toEqual([0.118, 0.249, 0.633, 0]);
    const ramp = effort(60, { kind: "ramp", from: 55, to: 115 });
    const down = effort(60, { kind: "ramp", from: 115, to: 55 });
    for (const step of [ramp, down])
      expect(shareOf({ ...mixed, steps: [step] })).toEqual([0.189, 0.543, 0.268, 0]);
  });

  it("shows how much of Plans A and B is moderate and hard", () => {
    const [planA, planB] = [viewsOf(PLAN_A), viewsOf(PLAN_B)];
    const roundedIn = ({ loadPerBand: { easy, moderate, hard } }: WeekView) =>
      [easy, moderate, hard].map(Math.round);
    expect([planA[2], planA[9], planB[7]].map(roundedIn)).toEqual([
      [333, 0, 67],
      [359, 0, 64],
      [128, 81, 52],
    ]);
  });

  it("is marked as estimated for a ride without steps", () => {
    const groupRide = { ...eventRide(SATURDAY, "Group ride", 90), role: "group-ride" } as const;
    expect(shareOf(groupRide)).toEqual([0, 0, 0, 1]);
    const hardRide = { ...session(groupRide), statedEffort: "hard" } as const;
    const { load } = loadOf(hardRide, PROVISIONAL_THRESHOLDS);
    expect(loadPerBandOf(hardRide)).toEqual({ easy: 0, moderate: 0, hard: 0, estimated: load });
  });

  it.each([
    ["Plan A", PLAN_A],
    ["Plan B", PLAN_B],
  ])("adds up to the load that the checks use, in each week of %s", (_name, written) => {
    for (const { load, loadPerBand } of viewsOf(written))
      expect(sum(Object.values(loadPerBand))).toBeCloseTo(load, 6);
  });

  it("is 0 in every band for a ride at no power", () => {
    const coasting: WrittenRide = { ...easyRide(TUESDAY, 60), steps: [effort(60, at(0))] };
    const nothing = { easy: 0, moderate: 0, hard: 0, estimated: 0 };
    expect(loadPerBandOf(session(coasting))).toEqual(nothing);
  });

  it("leaves out the event, which stands beside the bar", () => {
    const views = viewsOf(PLAN_A);
    expect(views.flatMap(({ number, events }) => events.map(({ name }) => [number, name]))).toEqual(
      [[12, "Century"]],
    );
    expect(views[11].loadPerBand.estimated).toBe(0);
  });
});

describe("the key sessions of a week", () => {
  const textsOf = (rides: readonly WrittenRide[], answers: Partial<AthleteCard> = {}) =>
    viewsOf(planOf([{ rides }], answers))[0].keySessions;

  it("are written as intervals, mean power and kind", () => {
    expect(viewsOf(PLAN_A).map(({ keySessions }) => keySessions.join("; "))).toEqual([
      "VO2max 4 × 5 min at 106% of FTP",
      "VO2max 5 × 5 min at 106% of FTP",
      "VO2max 6 × 5 min at 106% of FTP",
      "",
      "VO2max 4 × 5 min at 109% of FTP",
      "VO2max 5 × 5 min at 109% of FTP",
      "VO2max 6 × 5 min at 109% of FTP",
      "",
      "VO2max 4 × 5 min at 112% of FTP",
      "VO2max 5 × 5 min at 112% of FTP",
      "VO2max 3 × 5 min at 112% of FTP",
      "VO2max 2 × 5 min at 112% of FTP",
    ]);
  });

  it("show intervals of different length, and steps without a rest between them as one", () => {
    const work = [
      ...sets(1, [effort(10, at(90)), effort(2, at(94))], 3),
      ...sets(1, [effort(6, at(90))], 3),
    ];
    expect(textsOf([keyRide(TUESDAY, "Uneven", work, AROUND)])).toEqual([
      "sweet spot 12 + 6 min at 90% of FTP",
    ]);
  });

  it("are counted when a week has the same one again", () => {
    const again = (weekday: typeof THURSDAY | typeof SATURDAY) => ({ ...intervals(4), weekday });
    const once = "VO2max 4 × 5 min at 110% of FTP";
    expect(textsOf([intervals(4), again(THURSDAY)])).toEqual([`${once}, twice`]);
    expect(textsOf([intervals(4), again(THURSDAY), again(SATURDAY)])).toEqual([`${once}, 3 times`]);
  });

  it("are joined by a fitness test, an own hard group ride and a ride that may be hard", () => {
    const test: WrittenRide = { ...intervals(4), role: "fitness-test" };
    expect(textsOf([test])).toEqual(["fitness test"]);
    const written = planOf([{ rides: [eventRide(SATURDAY, "Club ride", 90)] }], {
      rules: [{ kind: "group-ride", weekday: SATURDAY, minutes: 90, effort: "hard" }],
    });
    const [week] = written.plan.weeks;
    const textsWhen = (role: PlanSession["role"], statedEffort: PlanSession["statedEffort"]) => {
      const sessions = week.sessions.map((ride): PlanSession => ({
        ...ride,
        role,
        statedEffort,
      }));
      const plan = { ...written.plan, weeks: [{ ...week, sessions }] };
      return viewsOf({ ...written, plan })[0].keySessions;
    };
    expect(textsWhen("group-ride", "hard")).toEqual(["own hard group ride"]);
    expect(textsWhen("group-ride", null)).toEqual([]);
    expect(textsWhen("training", "hard")).toEqual(["Club ride, hard"]);
    expect(textsWhen("training", null)).toEqual(["Club ride, effort unknown"]);
    expect(textsWhen("training", "easy")).toEqual([]);
  });
});

describe("the results of the checks", () => {
  const idsIn = ({ failed, disputed, notMeasurable, notApplicable, passed }: PlanResults) => [
    ...[...failed, ...disputed, ...notMeasurable, ...notApplicable].flatMap(({ rules }) => rules),
    ...passed,
  ];

  it.each([
    ["Plan A", PLAN_A],
    ["Plan B", PLAN_B],
    ["Plan C", PLAN_C],
  ])("show each check once for %s", (_name, written) => {
    const ids = idsIn(resultsOf(written, [...QUALITY_DISPUTES, ...KNOWN_BREAKS]));
    expect(ids.map(({ id }) => id).sort()).toEqual(PLAN_CHECKS.map(({ id }) => id).sort());
  });

  it("join only checks that exist", () => {
    const ids = PLAN_CHECKS.map(({ id }) => id);
    expect(
      ONE_PROBLEM.flatMap(({ checkIds }) => checkIds).filter((id) => !ids.includes(id)),
    ).toEqual([]);
  });

  const RETURNS = planOf([loading(4), loading(5), EASIER, loading(4, 270)]);
  const problemWith = (results: PlanResults["failed"], checkId: string) =>
    results.find(({ rules }) => rules.some(({ id }) => id === checkId));

  it("show two checks that name the same week as one problem, with the week once", () => {
    const { failed } = resultsOf(RETURNS);
    for (const { checkIds } of ONE_PROBLEM) {
      const problem = problemWith(failed, checkIds[0]);
      expect(problem?.rules.map(({ id }) => id)).toEqual(checkIds);
      expect(problem?.places.map(({ where, messages }) => [where, messages.length])).toEqual([
        ["Week 4", 2],
      ]);
    }
  });

  it("keep a disputed check out of the problem of its partner", () => {
    const dispute = { plan: RETURNS.plan.title, checkId: "load-rises", reason: "a test" };
    const { failed, disputed } = resultsOf(RETURNS, [dispute]);
    expect(problemWith(failed, "load-ramp")?.rules.map(({ id }) => id)).toEqual(["load-ramp"]);
    const partner = problemWith(disputed, "load-rises");
    expect(partner?.rules.map(({ id }) => id)).toEqual(["load-rises"]);
    expect(partner?.disputes).toEqual(["a test"]);
  });

  it("join the weeks with the same message, and keep the name of a ride", () => {
    const { disputed } = resultsOf(PLAN_A, [...QUALITY_DISPUTES, ...KNOWN_BREAKS]);
    const placesOf = (id: string) =>
      disputed.find(({ rules }) => rules[0].id === id)?.places.map(({ where }) => where);
    expect(placesOf("weekly-hours")).toEqual(["Weeks 3, 6 and 9", "Weeks 7 and 10", "Week 12"]);
    expect(placesOf("long-ride-grows")).toEqual([
      "Week 3, Long ride",
      "Week 7, Long ride",
      "Week 10, Long ride",
    ]);
    expect(placesOf("hard-session-types")).toEqual(["Whole plan"]);
  });
});

describe("the answers of the athlete", () => {
  const WEEKS = [loading(4), loading(5), loading(6)];

  it.each<readonly [AthleteRule, string]>([
    [{ kind: "weekday-blocked", weekday: 1 }, "no riding on Monday"],
    [{ kind: "weekday-minutes", weekday: 2, minutes: 45 }, "at most 45 minutes on Tuesday"],
    [{ kind: "weekday-without-hard", weekday: 3 }, "no hard riding on Wednesday"],
    [{ kind: "dates-blocked", from: "1999-01-13", to: "1999-01-14" }, "days off in week 2"],
    [{ kind: "dates-blocked", from: "2001-01-01", to: null }, "days off outside the plan"],
    [
      { kind: "dates-minutes", from: null, to: "1999-01-12", minutes: 30 },
      "days with at most 30 minutes in weeks 1 to 2",
    ],
    [
      { kind: "dates-without-hard", from: "1999-01-18", to: null },
      "days without hard riding in week 3",
    ],
    [
      { kind: "group-ride", weekday: 6, minutes: 90, effort: "easy" },
      "own group ride on Saturday, 90 minutes, easy",
    ],
  ])("say in words what the rule %o means", (rule, text) => {
    expect(athleteText(planOf(WEEKS, { rules: [rule] }))).toContain(`Also asked for: ${text}.`);
  });

  it("say one of a thing without an s", () => {
    const answers: Partial<AthleteCard> = {
      weeklyMinutesLimit: 60,
      longestRideMinutes: 60,
      maxHardSessionsPerWeek: 1,
      weeksOff: 1,
    };
    expect(athleteText(planOf(WEEKS, answers))).toBe(
      "Goal: general fitness. At most 1 hour a week and 1 hour a ride; rides on Tuesday, Thursday, Saturday and Sunday. Also asked for: at most 1 hard ride a week. The athlete rides regularly. Lately: 1 week off.",
    );
  });

  it("name the goal, the hours, the days and the recent riding", () => {
    expect(athleteText(PLAN_A)).toBe(
      "Goal: an event in week 12, a century. At most 8 hours a week and 8 hours a ride; rides on Tuesday, Wednesday, Thursday, Saturday and Sunday. The athlete rides regularly. Lately: 450 minutes a week.",
    );
    const back: Partial<AthleteCard> = {
      rideDays: { kind: "flexible" },
      testFirst: true,
      maxHardSessionsPerWeek: 2,
      recentRiding: "starting-again",
      weeksOff: 4,
      longestRecentRideMinutes: 60,
    };
    expect(athleteText(planOf(WEEKS, back))).toBe(
      "Goal: general fitness. At most 15 hours a week and 5 hours a ride; the rides have no fixed day. Also asked for: at most 2 hard rides a week; a fitness test first. The athlete starts riding again. Lately: 4 weeks off, longest ride 60 minutes.",
    );
  });
});
