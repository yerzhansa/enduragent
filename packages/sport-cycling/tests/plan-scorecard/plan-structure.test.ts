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
    ["no more than three steps", [100, 84, 70, 58, 48], "llttt"],
  ])("finds a taper that steps down: %s", (_name, minutes, kinds) => {
    const date = minutes.length === 4 ? "1999-01-31" : "1999-02-07";
    expect(kindsText(minutes, event(date))).toBe(kinds);
  });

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
  const intervals = { rides: [work(90)] };

  it.each<[string, Parameters<typeof writtenPlan>[1], readonly (readonly number[])[]]>([
    ["intervals, then a test", [intervals, { rides: [work(90), test] }], [[1, 2]]],
    ["a test, then intervals", [{ rides: [test] }, intervals, intervals], [[1, 2, 3]]],
    ["easy weeks with a test, then intervals", [easy, { rides: [test] }, intervals], [[1, 2, 3]]],
    [
      "a test in an easier week, then intervals",
      [{ rides: [easyRide(TUESDAY, 120)] }, { rides: [test] }, intervals],
      [[1, 2, 3]],
    ],
    ["easy weeks, then intervals", [easy, easy, intervals], [[1, 2], [3]]],
    [
      "a test, intervals, then a new kind",
      [{ rides: [test] }, intervals, { rides: [work(110)] }],
      [[1, 2], [3]],
    ],
  ])("does not start or end at a fitness test: %s", (_name, weeks, phases) => {
    expect(phasesOfWeeks(weeks)).toEqual(phases);
  });

  it("does not end when the first known kind follows hard rides of an unknown kind", () => {
    const plan = writtenPlan("Group ride", [easy, intervals]);
    const [first, ...rest] = plan.weeks;
    const unknown = first.sessions.map((ride) => ({
      ...ride,
      steps: null,
      statedEffort: "hard" as const,
    }));
    const changed = { ...plan, weeks: [{ ...first, sessions: unknown }, ...rest] };
    expect(structureOf({ plan: changed, athlete: SOUND_ATHLETE }).phases).toEqual([[1, 2]]);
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
