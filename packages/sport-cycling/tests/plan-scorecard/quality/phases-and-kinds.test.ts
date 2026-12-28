import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import { dateAfter } from "../../../src/plan-scorecard/civil-date.js";
import type { Weekday } from "../../../src/plan-scorecard/plan.js";
import { hardRidesThatFit } from "../../../src/plan-scorecard/quality/hard-ride-places.js";
import { planFactsOf } from "../../../src/plan-scorecard/quality/plan-facts.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { easyRide, SUNDAY, THURSDAY, TUESDAY, type WrittenRide } from "../plans/written-plan.js";
import { easy, intervals, long, NO_STEPS, resultOf, riders } from "./run-check.js";

type Kind = "threshold" | "vo2max";

const sessionIn = (kind: Kind, step: number): WrittenRide =>
  kind === "threshold" ? intervals(3, 10 + 2 * step, 98) : intervals(4 + step, 4, 112);

const threePhases = (kinds: readonly Kind[]) =>
  riders(
    kinds.flatMap((kind, block) => [
      ...[0, 1, 2].map((week) => [
        sessionIn(kind, block + week),
        easy(60),
        long(120 + 10 * (block + week)),
      ]),
      [easyRide(TUESDAY, 40), easy(40), long(70)],
    ]),
  );

describe("a plan that comes back to its first kind of work", () => {
  it.each([[["threshold", "vo2max", "threshold"]], [["vo2max", "threshold", "vo2max"]]] as const)(
    "has phases that differ: %s",
    (kinds) => {
      expect(resultOf("phases-differ", threePhases(kinds))).toBe("pass");
    },
  );
});

describe("a plan that never changes its work", () => {
  it.each([[["threshold", "threshold", "threshold"]], [["vo2max", "vo2max", "vo2max"]]] as const)(
    "has no phases that differ, however much the sessions grow: %s",
    (kinds) => {
      expect(resultOf("phases-differ", threePhases(kinds))).toBe("fail 9");
    },
  );
});

describe("a plan with one kind of work", () => {
  const weeks = (hard: readonly (WrittenRide | null)[]) =>
    riders(hard.map((each) => [...(each === null ? [] : [each]), easy(60), long(120)]));
  const [threshold, vo2max] = [sessionIn("threshold", 0), sessionIn("vo2max", 0)];

  it("differs when the last third has no key session left", () => {
    const none = [null, null, null];
    expect(resultOf("phases-differ", weeks([...none, ...none, ...none]))).toBe("not-applicable");
    expect(
      resultOf("phases-differ", weeks([threshold, threshold, threshold, ...none, ...none])),
    ).toBe("pass");
  });

  it("is not trusted to differ from a phase that holds a ride without steps", () => {
    const four = <Item>(item: Item): Item[] => Array.from({ length: 4 }, () => item);
    const unknown = { ...threshold, steps: null };
    const change = weeks([...four(threshold), ...four(vo2max)]);
    const open = weeks([threshold, unknown, threshold, threshold, ...four(vo2max)]);
    expect(resultOf("phases-differ", change)).toBe("pass");
    expect(resultOf("phases-differ", open)).toBe(NO_STEPS);
  });
});

describe("an athlete whose own rides or answers leave no room for a planned hard ride", () => {
  const easyWeek = [easyRide(TUESDAY, 60), easy(60), long(100)];
  const easyPlan = (athlete: Partial<AthleteCard>) => {
    const plan = riders(
      Array.from({ length: 10 }, () => easyWeek),
      athlete,
    );
    return ["hard-session-types", "phases-differ", "enough-hard-work", "tests-often-enough"].map(
      (id) => resultOf(id, plan),
    );
  };
  const NOT_APPLICABLE = Array.from({ length: 4 }, () => "not-applicable");
  const groupRide = (weekday: 3 | 6) =>
    ({ kind: "group-ride", weekday, minutes: 120, effort: "hard" }) as const;

  it.each<[string, Partial<AthleteCard>]>([
    ["no hard session a week", { maxHardSessionsPerWeek: 0 }],
    ["one a week, which is the group ride", { maxHardSessionsPerWeek: 1, rules: [groupRide(6)] }],
    [
      "a hard group ride between the only two ride days",
      {
        rideDays: { kind: "chosen", weekdays: [TUESDAY, THURSDAY] },
        rules: [groupRide(3)],
      },
    ],
    ["rides of at most 7 minutes", { longestRideMinutes: 7 }],
    [
      "no hard riding at any time",
      { rules: [{ kind: "dates-without-hard", from: null, to: null }] },
    ],
  ])("is not asked for key sessions or tests: %s", (_name, athlete) => {
    expect(easyPlan(athlete)).toEqual(NOT_APPLICABLE);
  });

  const NO_ESTIMATES =
    "missing: estimates of the athlete's fitness, which can take the place of a test";

  it.each<[string, Partial<AthleteCard>]>([
    ["no limit on hard sessions", {}],
    ["rides of at most 8 minutes", { longestRideMinutes: 8 }],
    [
      "two hard sessions a week, one of them the group ride",
      { maxHardSessionsPerWeek: 2, rules: [groupRide(6)] },
    ],
    [
      "one a week, and an easy group ride",
      { maxHardSessionsPerWeek: 1, rules: [{ ...groupRide(6), effort: "easy" }] },
    ],
    [
      "no hard riding in the first six weeks",
      { rules: [{ kind: "dates-without-hard", from: null, to: "1999-02-14" }] },
    ],
  ])("is asked for them when there is room: %s", (_name, athlete) => {
    expect(easyPlan(athlete)).toEqual(["fail plan", "not-applicable", "fail plan", NO_ESTIMATES]);
  });
});

describe("days for a hard ride at the border of a week or of the plan", () => {
  const easyWeek = [easyRide(TUESDAY, 60), easy(60), long(100)];
  const easyWeeks = (athlete: Partial<AthleteCard>) =>
    riders(
      Array.from({ length: 10 }, () => easyWeek),
      athlete,
    );
  const hardOnlyFrom = (from: string, to: string): readonly AthleteRule[] => [
    { kind: "dates-without-hard", from: null, to: dateAfter(from, -1) },
    { kind: "dates-without-hard", from: dateAfter(to, 1), to: null },
  ];
  const SUNDAY_AND_MONDAY = hardOnlyFrom("1999-01-10", "1999-01-11");
  const SUNDAY_TO_TUESDAY = hardOnlyFrom("1999-01-10", "1999-01-12");

  it("hold one hard ride and not two when they are a Sunday and the Monday after it", () => {
    const kindsWith = (rules: readonly AthleteRule[]) =>
      resultOf("hard-session-types", easyWeeks({ rules }));
    expect(kindsWith(SUNDAY_AND_MONDAY)).toBe("not-applicable");
    expect(kindsWith(SUNDAY_TO_TUESDAY)).toBe("fail plan");
  });

  it("do not ask two weeks for a key session when only one of them can have it", () => {
    const progressWith = (rules: readonly AthleteRule[]) =>
      resultOf("key-sessions-progress", riders([[intervals(3, 12, 91)], easyWeek], { rules }));
    expect(progressWith(SUNDAY_AND_MONDAY)).toBe("not-applicable");
    expect(progressWith(SUNDAY_TO_TUESDAY)).toBe("fail 2");
  });

  it("leave no place in the week of the event when own rides and the event fill it", () => {
    const { plan, athlete } = easyWeeks({
      goal: { kind: "event", date: "1999-03-14" },
      rules: ([1, 2, 3, 4] as const).map((weekday) => ({
        kind: "group-ride",
        weekday,
        minutes: 60,
        effort: "easy",
      })),
    });
    const { weeks } = planFactsOf(plan, athlete, PROVISIONAL_THRESHOLDS);
    expect(weeks.slice(-2).map(({ hardRidePlaces }) => hardRidePlaces.most)).toEqual([1, 0]);
  });

  const clubOn = (weekday: Weekday, onlyRideDay: Weekday): Partial<AthleteCard> => ({
    rideDays: { kind: "chosen", weekdays: [onlyRideDay] },
    rules: [{ kind: "group-ride", weekday, minutes: 120, effort: "hard" }],
  });

  it.each<[string, Weekday, Weekday]>([
    ["Monday", 1, SUNDAY],
    ["Sunday", SUNDAY, 1],
  ])(
    "are lost next to an own hard ride on %s, except at the edge of the plan",
    (_day, own, free) => {
      const { plan, athlete } = easyWeeks(clubOn(own, free));
      const facts = planFactsOf(plan, athlete, PROVISIONAL_THRESHOLDS);
      const places = facts.weeks.map(({ hardRidePlaces }) => hardRidePlaces);
      expect(hardRidesThatFit(places, PROVISIONAL_THRESHOLDS)).toBe(1);
    },
  );
});
