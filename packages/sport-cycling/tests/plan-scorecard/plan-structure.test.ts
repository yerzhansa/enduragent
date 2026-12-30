import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../src/plan-scorecard/athlete.js";
import { hardSessionTypeOf } from "../../src/plan-scorecard/hard-session-type.js";
import type { PlanSession, PlanStep, ScorecardPlan } from "../../src/plan-scorecard/plan.js";
import { planStructureOf } from "../../src/plan-scorecard/plan-structure.js";
import { PROVISIONAL_THRESHOLDS } from "../../src/plan-scorecard/thresholds/index.js";
import { PLAN_A } from "./plans/plan-a.js";
import { PLAN_B } from "./plans/plan-b.js";
import { PLAN_C } from "./plans/plan-c.js";
import { SOUND_ATHLETE } from "./plans/sound-plan.js";
import { TWELVE_WEEK_EXAMPLE } from "./plans/twelve-week-example.js";
import {
  at,
  between,
  easyRide,
  effort,
  eventRide,
  keyRide,
  sets,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  writtenPlan,
  type WrittenPlan,
} from "./plans/written-plan.js";

const structureOf = ({ plan, athlete }: WrittenPlan) =>
  planStructureOf(plan, athlete, PROVISIONAL_THRESHOLDS);
const kindsOf = (written: WrittenPlan) => structureOf(written).weeks.map(({ kind }) => kind);
const typesIn = (written: WrittenPlan, week: number) =>
  structureOf(written).weeks[week - 1].hardTypes;
const dropsIn = (written: WrittenPlan) =>
  structureOf(written)
    .weeks.filter(({ kind }) => kind !== "loading")
    .map(({ week, percentBelowLoading }) => [week.number, Math.round(percentBelowLoading ?? 0)]);

function planOfMinutes(
  minutes: readonly number[],
  athlete: Partial<AthleteCard> = {},
): WrittenPlan {
  const weeks = minutes.map((each) => ({ rides: each === 0 ? [] : [easyRide(TUESDAY, each)] }));
  return { plan: writtenPlan("Minutes", weeks), athlete: { ...SOUND_ATHLETE, ...athlete } };
}

describe("the structure read from a plan's steps agrees with the notes about it", () => {
  it("Plan A: three weeks up and one easier, twice, then two weeks and a two-week taper", () => {
    const { blocks, phases } = structureOf(PLAN_A);
    expect(blocks).toEqual([
      [1, 2, 3],
      [5, 6, 7],
      [9, 10],
    ]);
    expect(dropsIn(PLAN_A)).toEqual([
      [4, 44],
      [8, 44],
      [11, 40],
      [12, 56],
    ]);
    expect(kindsOf(PLAN_A).slice(10)).toEqual(["taper", "taper"]);
    expect(phases).toEqual([[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]);
    expect(typesIn(PLAN_A, 1)).toEqual(["vo2max"]);
  });

  it("Plan B: six flat weeks, one easier week, and tempo that becomes VO2max in week 4", () => {
    const { blocks, phases } = structureOf(PLAN_B);
    expect(blocks).toEqual([[1, 2, 3, 4, 5, 6], [8]]);
    expect(dropsIn(PLAN_B)).toEqual([[7, 38]]);
    expect(typesIn(PLAN_B, 3)).toEqual(["sweet-spot", "tempo"]);
    expect(typesIn(PLAN_B, 4)).toEqual(["sweet-spot", "vo2max"]);
    expect(phases).toEqual([
      [1, 2, 3],
      [4, 5, 6, 7, 8],
    ]);
  });

  it("Plan C: twelve loading weeks without a break or a change", () => {
    const { blocks, phases } = structureOf(PLAN_C);
    const all = Array.from({ length: 12 }, (_, index) => index + 1);
    expect([blocks, phases]).toEqual([[all], [all]]);
  });

  it("the 12-week example: three blocks with their own sessions, each with an easier week", () => {
    const { blocks, phases } = structureOf(TWELVE_WEEK_EXAMPLE);
    expect(blocks).toEqual([
      [1, 2, 3],
      [5, 6, 7],
      [9, 10, 11],
    ]);
    expect(phases).toEqual([
      [1, 2, 3, 4],
      [5, 6, 7, 8],
      [9, 10, 11, 12],
    ]);
    expect(dropsIn(TWELVE_WEEK_EXAMPLE)).toEqual([
      [4, 35],
      [8, 36],
      [12, 42],
    ]);
    expect([1, 4, 5, 9, 12].map((week) => typesIn(TWELVE_WEEK_EXAMPLE, week))).toEqual([
      ["sweet-spot", "vo2max"],
      ["sweet-spot"],
      ["threshold", "threshold"],
      ["threshold", "over-under"],
      ["test"],
    ]);
  });

  it.each([
    ["Plan A", PLAN_A],
    ["Plan B", PLAN_B],
    ["the 12-week example", TWELVE_WEEK_EXAMPLE],
  ] as const)("%s keeps its structure when every label in it is wrong", (_name, written) => {
    const mislabelled: ScorecardPlan = {
      ...written.plan,
      weeks: written.plan.weeks.map((week) => ({
        ...week,
        claimedPhase: "wrong",
        claimedEasier: week.claimedEasier !== true,
        sessions: week.sessions.map((session) => ({
          ...session,
          name: "Wrong",
          claimedPurpose: "wrong",
          role: session.role === "fitness-test" ? "training" : session.role,
        })),
      })),
    };
    const { weeks, blocks, phases } = structureOf({ ...written, plan: mislabelled });
    const expected = structureOf(written);
    expect([blocks, phases]).toEqual([expected.blocks, expected.phases]);
    const facts = ({ weeks: all }: { weeks: typeof weeks }) =>
      all.map(({ kind, hardTypes, trainingMinutes }) => ({ kind, hardTypes, trainingMinutes }));
    expect(facts({ weeks })).toEqual(facts(expected));
  });
});

describe("the kind of a week", () => {
  it("is light from 30 percent below the last loading week", () => {
    expect(kindsOf(planOfMinutes([100, 71, 100, 70]))).toEqual([
      "loading",
      "loading",
      "loading",
      "recovery",
    ]);
  });

  it("compares with the last loading week, not with another light week", () => {
    expect(kindsOf(planOfMinutes([100, 60, 60, 100]))).toEqual([
      "loading",
      "recovery",
      "recovery",
      "loading",
    ]);
  });

  const event = (date: string) => ({ goal: { kind: "event", date } }) as const;
  const repeated = (count: number, minutes: number) => Array.from({ length: count }, () => minutes);
  const kindsText = (minutes: readonly number[], athlete: Partial<AthleteCard> = {}) =>
    kindsOf(planOfMinutes(minutes, athlete))
      .map((kind) => kind[0])
      .join("");

  it.each([132, 127])(
    "is loading in a long run of equal weeks after a week of %i minutes, event or not",
    (first) => {
      const minutes = [first, ...repeated(14, 90)];
      expect(kindsText(minutes)).toBe("l".repeat(15));
      expect(kindsText(minutes, event("1999-04-18"))).toBe("l".repeat(15));
    },
  );

  it.each<[string, readonly number[], string]>([
    ["three light weeks are still a rest", [100, 60, 60, 60, 100], "lrrrl"],
    ["four are a new load", [100, 60, 60, 60, 60, 100], "llllll"],
    ["a rest inside the new load is found", [100, 60, 60, 60, 40, 60], "llllrl"],
    ["a rest that opens the new load is found", [100, 40, 65, 65, 65, 65], "lrllll"],
    ["the load may drop twice", [200, 90, 90, 90, 90, 60, 60, 60, 60], "lllllllll"],
    ["the load may drop twice at once", [200, 60, 60, 60, 60, 90], "llllll"],
    ["empty weeks do not end the run", [100, 60, 60, 0, 60, 60], "lllell"],
    ["empty weeks do not count in it", [100, 60, 60, 0, 60, 100], "lrrerl"],
  ])("follows a load that stays lower: %s", (_name, minutes, kinds) => {
    expect(kindsText(minutes)).toBe(kinds);
  });

  it("is a taper for up to three weeks before the event, also after a lower load", () => {
    expect(kindsText([100, 100, 60, 50, 40], event("1999-02-07"))).toBe("llttt");
    expect(kindsText([100, 60, 60, 60, 60], event("1999-02-07"))).toBe("lllll");
    expect(kindsText([132, ...repeated(6, 90), 60, 40], event("1999-03-07"))).toBe("llllllltt");
  });

  it.each([
    ["a first step of 25 percent", [100, 100, 75, 55], "lltt"],
    ["a first step of 15 percent", [100, 100, 85, 55], "lltt"],
    ["a first step of 14 percent", [100, 100, 86, 55], "lllt"],
    ["a small cut in the event's own week", [100, 60, 100, 80], "lrlt"],
    ["a week that is heavier than the easier week before it", [100, 60, 80, 50], "lrlt"],
    ["no more than three small steps", [100, 84, 70, 58, 48], "llttt"],
    ["three small steps", [100, 100, 85, 73, 60], "llttt"],
    ["two equal weeks after the first step", [100, 100, 75, 75, 50], "llttt"],
    ["four weeks after a first step of 30 percent", [100, 60, 50, 40, 30], "ltttt"],
    ["a small fall before the first step", [100, 95, 92, 90, 60], "llllt"],
    ["a heavier week long ago", [132, 90, 90, 88, 60], "llllt"],
  ])("finds a taper that steps down: %s", (_name, minutes, kinds) => {
    const date = minutes.length === 4 ? "1999-01-31" : "1999-02-07";
    expect(kindsText(minutes, event(date))).toBe(kinds);
  });

  it("measures every week of the taper against the last loading week before it", () => {
    const { weeks } = structureOf(planOfMinutes([100, 100, 85, 73, 60], event("1999-02-07")));
    const below = weeks.map(({ percentBelowLoading }) => percentBelowLoading ?? 0);
    expect(below.map(Math.round)).toEqual([0, 0, 15, 27, 40]);
  });

  it("does not change the weeks up to the event when weeks follow it", () => {
    const inWeekFour = event("1999-01-31");
    expect(kindsText([100, 100, 60, 40], inWeekFour)).toBe("lltt");
    expect(kindsText([100, 100, 60, 40, 40, 40], inWeekFour).slice(0, 4)).toBe("lltt");
    const minutes = fc.integer({ min: 0, max: 200 });
    const upTo = fc.array(minutes, { minLength: 4, maxLength: 4 });
    fc.assert(
      fc.property(upTo, fc.array(minutes, { maxLength: 5 }), (before, after) => {
        const alone = kindsText(before, inWeekFour);
        expect(kindsText([...before, ...after], inWeekFour).slice(0, 4)).toBe(alone);
      }),
      { seed: 20_261_228, numRuns: 500 },
    );
  });

  it.each([0, -10, 0.5, 99, 100, 200, Number.NaN])(
    "ends for a light week from %d percent below, whatever the number of light weeks",
    (value) => {
      const { structure } = PROVISIONAL_THRESHOLDS;
      const { plan, athlete } = planOfMinutes([100, ...repeated(6, 60), 0, 60, 30]);
      for (const most of [-1, 0, 3, 50]) {
        const thresholds = {
          ...PROVISIONAL_THRESHOLDS,
          structure: {
            ...structure,
            lightWeekBelowLoading: { ...structure.lightWeekBelowLoading, value },
            mostLightWeeksInARow: { ...structure.mostLightWeeksInARow, value: most },
          },
        };
        expect(planStructureOf(plan, athlete, thresholds).weeks).toHaveLength(10);
      }
    },
  );

  it("keeps a week that steps down as a loading week when no event follows", () => {
    expect(kindsText([100, 100, 75, 55])).toBe("llll");
  });

  it("is empty without a ride, which ends a block and is no recovery week", () => {
    const { weeks, blocks } = structureOf(planOfMinutes([0, 100, 0, 100]));
    expect(weeks.map(({ kind, block, phase }) => [kind, block, phase])).toEqual([
      ["empty", null, null],
      ["loading", 1, 1],
      ["empty", null, 1],
      ["loading", 2, 1],
    ]);
    expect(blocks).toEqual([[2], [4]]);
  });

  it("is a taper only when the light weeks lead to the athlete's event", () => {
    const eventInWeekFour = event("1999-01-31");
    const minutes = [100, 60, 100, 60];
    expect(kindsOf(planOfMinutes(minutes, eventInWeekFour))).toEqual([
      "loading",
      "recovery",
      "loading",
      "taper",
    ]);
    expect(kindsOf(planOfMinutes(minutes)).at(-1)).toBe("recovery");
    expect(kindsOf(planOfMinutes([100, 60, 60, 100], eventInWeekFour)).slice(1, 3)).toEqual([
      "recovery",
      "recovery",
    ]);
    expect(kindsOf(planOfMinutes([...minutes, 60], eventInWeekFour)).at(-1)).toBe("recovery");
  });

  it("leaves the event's own minutes out", () => {
    const plan = writtenPlan("Event", [
      { rides: [easyRide(TUESDAY, 100)] },
      { rides: [easyRide(TUESDAY, 50), eventRide(SUNDAY, "Synthetic Gran Fondo", 300)] },
    ]);
    const goal = { kind: "event", date: "1999-01-17" } as const;
    const [, last] = structureOf({ plan, athlete: { ...SOUND_ATHLETE, goal } }).weeks;
    expect([last.kind, last.trainingMinutes]).toEqual(["taper", 50]);
  });

  it("counts a ride the plan calls an event when the athlete has no event that day", () => {
    const plan = writtenPlan("Event", [
      { rides: [easyRide(TUESDAY, 100)] },
      { rides: [easyRide(TUESDAY, 50), eventRide(SUNDAY, "Synthetic Gran Fondo", 50)] },
    ]);
    const [, last] = structureOf({ plan, athlete: SOUND_ATHLETE }).weeks;
    expect([last.kind, last.trainingMinutes]).toEqual(["loading", 100]);
  });
});

describe("a new phase", () => {
  const work = (percent: number, minutes = 10) =>
    keyRide(THURSDAY, "Intervals", sets(3, [effort(minutes, at(percent))], 5), {
      warmUp: 10,
      coolDown: 10,
    });
  const phasesOf = (...weeks: readonly (readonly number[])[]) =>
    structureOf({
      plan: writtenPlan(
        "Phases",
        weeks.map((percents) => ({ rides: percents.map((percent) => work(percent)) })),
      ),
      athlete: SOUND_ATHLETE,
    }).phases;

  it("starts when a loading week brings a kind of hard session the phase did not have", () => {
    expect(phasesOf([90], [90, 110], [110, 90], [90, 80])).toEqual([[1], [2, 3], [4]]);
  });

  it("starts again when an earlier kind comes back", () => {
    expect(phasesOf([90], [110], [90])).toEqual([[1], [2], [3]]);
  });

  const test = keyRide(SUNDAY, "Test", [effort(20, { kind: "all-out" })], {
    warmUp: 20,
    coolDown: 20,
  });
  const phasesOfWeeks = (weeks: Parameters<typeof writtenPlan>[1]) =>
    structureOf({ plan: writtenPlan("Test", weeks), athlete: SOUND_ATHLETE }).phases;
  const easy = { rides: [easyRide(TUESDAY, 60)] };
  const repeatedWeeks = (count: number, minutes: number) =>
    Array.from({ length: count }, () => ({ rides: [easyRide(TUESDAY, minutes)] }));
  const intervals = { rides: [work(90)] };

  it.each<[string, Parameters<typeof writtenPlan>[1], readonly (readonly number[])[]]>([
    ["intervals, then a test", [intervals, { rides: [work(90), test] }], [[1, 2]]],
    ["a test, then intervals", [{ rides: [test] }, intervals, intervals], [[1, 2, 3]]],
    ["easy weeks with a test, then intervals", [easy, { rides: [test] }, intervals], [[1, 2], [3]]],
    [
      "a test in an easier week, then intervals",
      [{ rides: [easyRide(TUESDAY, 120)] }, { rides: [test] }, { rides: [work(90, 30)] }],
      [[1, 2], [3]],
    ],
    [
      "three easy weeks, a test in an easier week, then intervals",
      [...repeatedWeeks(3, 120), { rides: [test] }, { rides: [work(90, 30)] }],
      [[1, 2, 3, 4], [5]],
    ],
    [
      "intervals that first appear in an easier week",
      [{ rides: [easyRide(TUESDAY, 120)] }, { rides: [work(90, 5)] }, { rides: [work(90, 30)] }],
      [[1, 2], [3]],
    ],
    [
      "a new kind that first appears in an easier week",
      [{ rides: [work(90, 30)] }, { rides: [work(110, 5)] }, { rides: [work(110, 30)] }],
      [[1, 2], [3]],
    ],
    ["easy weeks, then intervals", [easy, easy, intervals], [[1, 2], [3]]],
    [
      "a test, an easier week, then intervals",
      [{ rides: [easyRide(TUESDAY, 90), test] }, easy, { rides: [work(90, 30)] }],
      [[1, 2, 3]],
    ],
    [
      "a test, intervals, then a new kind",
      [{ rides: [test] }, intervals, { rides: [work(110)] }],
      [[1, 2], [3]],
    ],
  ])("does not start or end at a fitness test: %s", (_name, weeks, phases) => {
    expect(phasesOfWeeks(weeks)).toEqual(phases);
  });

  it("does not end when the first known kind follows hard rides of an unknown kind", () => {
    const phasesWithUnknownWeek = (
      unknownWeek: number,
      weeks: Parameters<typeof writtenPlan>[1],
    ) => {
      const plan = writtenPlan("Group ride", weeks);
      const changed = plan.weeks.map((week) =>
        week.number === unknownWeek
          ? {
              ...week,
              sessions: week.sessions.map((ride) => ({
                ...ride,
                steps: null,
                statedEffort: "hard" as const,
              })),
            }
          : week,
      );
      return structureOf({ plan: { ...plan, weeks: changed }, athlete: SOUND_ATHLETE }).phases;
    };
    expect(phasesWithUnknownWeek(1, [easy, intervals])).toEqual([[1, 2]]);
    expect(phasesWithUnknownWeek(2, [easy, easy, intervals])).toEqual([[1, 2, 3]]);
    const longWeek = { rides: [easyRide(TUESDAY, 120)] };
    expect(phasesWithUnknownWeek(2, [longWeek, easy, { rides: [work(90, 30)] }])).toEqual([
      [1, 2, 3],
    ]);
  });
});

describe("the type of a hard session", () => {
  const ride = (steps: readonly PlanStep[] | null, change: Partial<PlanSession> = {}) => ({
    id: "ride",
    name: "Ride",
    role: "training" as const,
    date: null,
    minutes: 60,
    steps,
    statedEffort: null,
    claimedPurpose: null,
    ...change,
  });
  const typeOf = (...args: Parameters<typeof ride>) =>
    hardSessionTypeOf(ride(...args), PROVISIONAL_THRESHOLDS);
  const allOut = (minutes: number) => effort(minutes, { kind: "all-out" });

  it.each([
    [75, null],
    [76, "tempo"],
    [87, "tempo"],
    [88, "sweet-spot"],
    [94, "sweet-spot"],
    [95, "threshold"],
    [105, "threshold"],
    [106, "vo2max"],
    [120, "vo2max"],
    [121, "anaerobic"],
  ] as const)("reads work at %s%% as %s", (percent, type) => {
    expect(typeOf(sets(3, [effort(5, at(percent))], 3))).toBe(type);
  });

  it("is the type with the most minutes, and the harder one when two are equal", () => {
    const mixed = (first: number, second: number) =>
      typeOf([effort(first, at(90)), effort(5, at(50)), effort(second, at(110))]);
    expect([mixed(10, 9), mixed(9, 9), mixed(9, 10)]).toEqual(["sweet-spot", "vo2max", "vo2max"]);
  });

  it("is over-under only when most hard minutes go back and forth over threshold", () => {
    const pair = [effort(2, at(95)), effort(1, at(105))];
    const pairs = (count: number) => Array.from({ length: count }, () => pair).flat();
    expect(typeOf(pairs(4))).toBe("over-under");
    expect(typeOf([...pairs(4), effort(5, at(50)), effort(20, at(90))])).toBe("sweet-spot");
    const besideOtherWork = (minutes: number) =>
      typeOf([...pairs(4), effort(5, at(50)), effort(minutes, at(90))]);
    expect([besideOtherWork(11), besideOtherWork(12)]).toEqual(["over-under", "threshold"]);
    expect(typeOf(sets(4, [effort(2, at(95))], 1))).toBe("threshold");
    const apart = [effort(6, at(95)), effort(3, at(50)), effort(6, at(105))];
    expect(typeOf(apart)).toBe("threshold");
    expect(typeOf([effort(6, between(90, 96)), effort(6, at(100))])).toBe("threshold");
  });

  it("is a test for one long all-out effort, whatever the role says", () => {
    expect(typeOf([allOut(20)])).toBe("test");
    expect(typeOf(sets(3, [effort(10, at(90))], 5), { role: "fitness-test" })).toBe("sweet-spot");
    expect(typeOf(sets(20, [allOut(0.5)], 4))).toBe("anaerobic");
  });

  it("is not stated for a hard ride without steps, and nothing for an easy ride or an event", () => {
    expect(typeOf(null, { statedEffort: "hard" })).toBe("not-stated");
    expect(typeOf(null, { statedEffort: "easy" })).toBeNull();
    expect(typeOf(null, { role: "event" })).toBeNull();
  });
});
