import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../src/plan-scorecard/athlete.js";
import { dayNumber } from "../../src/plan-scorecard/civil-date.js";
import { hardBlockedBy, minutesLimitOn, openDaysOf } from "../../src/plan-scorecard/day-limits.js";
import { effortOf } from "../../src/plan-scorecard/intensity.js";
import type { PlanSession, PlanStep, ScorecardPlan } from "../../src/plan-scorecard/plan.js";
import { weeksWithoutPlacement, type PlacementRules } from "../../src/plan-scorecard/placement.js";
import { PROVISIONAL_THRESHOLDS } from "../../src/plan-scorecard/thresholds/index.js";
import { outcomeOf, textsOf, weeksIn } from "./check-outcome.js";
import { HANG_LIMIT_MS } from "./hang-limit.js";
import { hardRide, SOUND_ATHLETE, withoutDates } from "./plans/sound-plan.js";
import { at, easyRide, SUNDAY, TUESDAY, writtenPlan } from "./plans/written-plan.js";

const FLEXIBLE = { rideDays: { kind: "flexible" } } as const satisfies Partial<AthleteCard>;
const MONDAY = 1;
const THURSDAY = 4;

const openOnly = (...open: readonly number[]): AthleteRule[] =>
  ([1, 2, 3, 4, 5, 6, 7] as const)
    .filter((weekday) => !open.includes(weekday))
    .map((weekday) => ({ kind: "weekday-blocked", weekday }));

const steps = (percent: number, minutes: number): PlanStep[] => [{ minutes, target: at(percent) }];
const undatedPlan = (...weeks: Parameters<typeof writtenPlan>[1]) =>
  withoutDates(writtenPlan("Undated", weeks));

describe("a flexible week that no choice of days can save", () => {
  it("fails the day limits when two long rides share one long day", () => {
    const plan = undatedPlan({ rides: [easyRide(TUESDAY, 120), easyRide(SUNDAY, 120)] });
    const rules: AthleteRule[] = [
      ...openOnly(MONDAY, TUESDAY),
      { kind: "weekday-minutes", weekday: MONDAY, minutes: 20 },
    ];
    expect(textsOf(outcomeOf("day-minutes", plan, { ...FLEXIBLE, rules }))).toEqual([
      "Week 1, Easy ride on any day: the ride is above the athlete's limit on every open day that the longer rides leave free; measured 120 minutes, expected at most 20 minutes (the athlete's answer \"at most 20 minutes on Monday\").",
    ]);
  });

  it("compares the longest rides with the longest days, one by one", () => {
    const plan = undatedPlan({ rides: [easyRide(TUESDAY, 90), easyRide(SUNDAY, 90)] });
    const limits = (tuesday: number): AthleteRule[] => [
      ...openOnly(MONDAY, TUESDAY),
      { kind: "weekday-minutes", weekday: MONDAY, minutes: 90 },
      { kind: "weekday-minutes", weekday: TUESDAY, minutes: tuesday },
    ];
    const outcome = (tuesday: number) =>
      textsOf(outcomeOf("day-minutes", plan, { ...FLEXIBLE, rules: limits(tuesday) }));
    expect(outcome(89)).toEqual([expect.stringContaining("expected at most 89 minutes")]);
    expect(outcome(90)).toEqual(["pass"]);
  });

  it("fails the no-hard days when two hard rides share one day that allows them", () => {
    const plan = undatedPlan({ rides: [hardRide(TUESDAY), hardRide(SUNDAY)] });
    const rules: AthleteRule[] = [
      ...openOnly(MONDAY, TUESDAY),
      { kind: "weekday-without-hard", weekday: MONDAY },
    ];
    expect(textsOf(outcomeOf("days-without-hard", plan, { ...FLEXIBLE, rules }))).toEqual([
      'Week 1: the week holds more hard rides than open days that allow hard riding; measured 2 sessions, expected at most 1 session (the athlete\'s answer "no hard riding on Monday").',
    ]);
  });

  it("says how many of three hard rides there is room for", () => {
    const plan = undatedPlan({ rides: [hardRide(TUESDAY), hardRide(THURSDAY), hardRide(SUNDAY)] });
    const rules: AthleteRule[] = [
      ...openOnly(MONDAY, TUESDAY, THURSDAY),
      { kind: "weekday-without-hard", weekday: MONDAY },
      { kind: "weekday-without-hard", weekday: TUESDAY },
    ];
    expect(textsOf(outcomeOf("days-without-hard", plan, { ...FLEXIBLE, rules }))).toEqual([
      expect.stringContaining("measured 3 sessions, expected at most 1 session"),
    ]);
  });

  it("needs no space next to a dated easy ride", () => {
    const dated = writtenPlan("Monday", [{ rides: [easyRide(MONDAY, 60)] }]);
    const undated = undatedPlan({ rides: [hardRide(TUESDAY)] });
    const sessions = [...dated.weeks[0].sessions, ...undated.weeks[0].sessions];
    const plan: ScorecardPlan = { ...dated, weeks: [{ ...dated.weeks[0], sessions }] };
    const athlete = { ...FLEXIBLE, rules: openOnly(MONDAY, TUESDAY) };
    expect(
      weeksWithoutPlacement(plan, { ...SOUND_ATHLETE, ...athlete }, PROVISIONAL_THRESHOLDS, {
        dayMinutes: true,
        daysWithoutHard: true,
        hardDaySpacing: true,
      }),
    ).toEqual([]);
  });

  it("carries the last hard day through every week, not only into the next one", () => {
    const plan = undatedPlan(...[1, 2, 3].map(() => ({ rides: [hardRide(TUESDAY)] })));
    const offUntil = (from: string, to: string): AthleteRule => ({
      kind: "dates-blocked",
      from,
      to,
    });
    const rules: AthleteRule[] = [
      offUntil("1999-01-04", "1999-01-09"),
      offUntil("1999-01-12", "1999-01-16"),
      offUntil("1999-01-19", "1999-01-24"),
    ];
    expect(weeksIn(outcomeOf("hard-day-spacing", plan, { ...FLEXIBLE, rules }))).toEqual([3]);
  });

  it("fails the spacing next to a dated hard ride, also over the edge of the week", () => {
    const dated = writtenPlan("Edge", [{ rides: [hardRide(SUNDAY)] }, { rides: [] }]);
    const undated = undatedPlan({ rides: [] }, { rides: [hardRide(TUESDAY)] });
    const plan: ScorecardPlan = { ...dated, weeks: [dated.weeks[0], undated.weeks[1]] };
    const spacing = (...open: readonly number[]) =>
      outcomeOf("hard-day-spacing", plan, { ...FLEXIBLE, rules: openOnly(...open) });
    expect(weeksIn(spacing(MONDAY))).toEqual([2]);
    expect(spacing(MONDAY, TUESDAY).result).toBe("not-measurable");
    expect(spacing(TUESDAY).result).toBe("pass");
  });

  it("fails the spacing between two weeks without dates, and names the later one", () => {
    const plan = undatedPlan({ rides: [hardRide(TUESDAY)] }, { rides: [hardRide(TUESDAY)] });
    const rules: AthleteRule[] = [
      { kind: "dates-blocked", from: "1999-01-04", to: "1999-01-09" },
      { kind: "dates-blocked", from: "1999-01-12", to: "1999-01-17" },
    ];
    expect(textsOf(outcomeOf("hard-day-spacing", plan, { ...FLEXIBLE, rules }))).toEqual([
      "Week 2: no choice of open days keeps the week's hard rides apart from every hard session; measured 1 session, expected at most 0 sessions (the app's promise in packages/sport-cycling/tests/creation-draft-body.test.ts).",
    ]);
  });

  it("fails when the only day away from a dated hard ride is too short", () => {
    const dated = writtenPlan("Monday", [{ rides: [hardRide(MONDAY)] }]);
    const undated = undatedPlan({ rides: [hardRide(TUESDAY)] });
    const sessions = [...dated.weeks[0].sessions, ...undated.weeks[0].sessions];
    const plan: ScorecardPlan = { ...dated, weeks: [{ ...dated.weeks[0], sessions }] };
    const fit = (thursdayMinutes: number) => {
      const rules: AthleteRule[] = [
        ...openOnly(MONDAY, TUESDAY, THURSDAY),
        { kind: "weekday-minutes", weekday: THURSDAY, minutes: thursdayMinutes },
      ];
      const athlete = { ...FLEXIBLE, rules };
      return ["day-minutes", "hard-day-spacing", "flexible-rides-fit"].map(
        (id) => outcomeOf(id, plan, athlete).result,
      );
    };
    expect(fit(69)).toEqual(["not-measurable", "not-measurable", "fail"]);
    expect(fit(70)).toEqual(["pass", "not-measurable", "pass"]);
  });

  it("fails when each rule has a choice of days but no choice keeps them all", () => {
    const plan = undatedPlan({ rides: [hardRide(TUESDAY), easyRide(SUNDAY, 90)] });
    const rules: AthleteRule[] = [
      ...openOnly(MONDAY, THURSDAY),
      { kind: "weekday-minutes", weekday: MONDAY, minutes: 70 },
      { kind: "weekday-without-hard", weekday: MONDAY },
    ];
    const athlete = { ...FLEXIBLE, rules };
    expect(outcomeOf("day-minutes", plan, athlete).result).toBe("not-measurable");
    expect(outcomeOf("days-without-hard", plan, athlete).result).toBe("not-measurable");
    expect(textsOf(outcomeOf("flexible-rides-fit", plan, athlete))).toEqual([
      "Week 1: no choice of open days keeps the minutes of each day, the days without hard riding and the space between hard rides at the same time; measured 1 session, expected at most 0 sessions (the app's promise in packages/sport-cycling/tests/creation-draft-body.test.ts).",
    ]);
  });
});

const NO_RULES: PlacementRules = {
  dayMinutes: false,
  daysWithoutHard: false,
  hardDaySpacing: false,
};
const RULE_SETS: readonly PlacementRules[] = [
  { ...NO_RULES, dayMinutes: true },
  { ...NO_RULES, daysWithoutHard: true },
  { ...NO_RULES, hardDaySpacing: true },
  { dayMinutes: true, daysWithoutHard: true, hardDaySpacing: true },
];

const CHECKED_RULES = [
  ["day-minutes", RULE_SETS[0]],
  ["days-without-hard", RULE_SETS[1]],
  ["hard-day-spacing", RULE_SETS[2]],
] as const;

function placementsOf(rides: readonly PlanSession[], days: readonly string[]): string[][] {
  if (rides.length === 0) return [[]];
  return days.flatMap((day) =>
    placementsOf(
      rides.slice(1),
      days.filter((other) => other !== day),
    ).map((rest) => [day, ...rest]),
  );
}

const isHard = (session: PlanSession) => effortOf(session, PROVISIONAL_THRESHOLDS) === "hard";

function keepsDayRules(
  ride: PlanSession,
  date: string,
  athlete: AthleteCard,
  rules: PlacementRules,
): boolean {
  const limit = rules.dayMinutes ? minutesLimitOn(athlete, date) : null;
  if (limit !== null && ride.minutes > limit.minutes) return false;
  return !rules.daysWithoutHard || !isHard(ride) || hardBlockedBy(athlete, date) === null;
}

function someChoiceEnds(
  wanted: "kept" | "broken",
  plan: ScorecardPlan,
  athlete: AthleteCard,
  rules: PlacementRules,
): boolean {
  const dated = plan.weeks.flatMap(({ sessions }) =>
    sessions.filter(isHard).flatMap(({ date }) => (date === null ? [] : [dayNumber(date)])),
  );
  const search = (index: number, hardDays: readonly number[]): boolean => {
    const week = plan.weeks.at(index);
    if (week === undefined) return wanted === "kept";
    const rides = week.sessions.filter(({ date }) => date === null);
    return placementsOf(rides, openDaysOf(week, athlete, null)).some((days) => {
      const taken = [...hardDays];
      const kept = rides.every((ride, position) => {
        const date = days[position];
        if (!keepsDayRules(ride, date, athlete, rules)) return false;
        if (!isHard(ride)) return true;
        const day = dayNumber(date);
        const apart = [...dated, ...taken].every((other) => Math.abs(day - other) >= 2);
        taken.push(day);
        return apart || !rules.hardDaySpacing;
      });
      return wanted === "kept"
        ? kept && search(index + 1, taken)
        : !kept || search(index + 1, taken);
    });
  };
  return search(0, []);
}

function datedRidesKeep(plan: ScorecardPlan, athlete: AthleteCard, rules: PlacementRules) {
  const dated = plan.weeks.flatMap(({ sessions }) =>
    sessions.flatMap((ride) => (ride.date === null ? [] : [{ ride, date: ride.date }])),
  );
  const days = dated.map(({ date }) => dayNumber(date));
  const apart = days.slice(1).every((day, index) => day - days[index] >= 2);
  return (
    dated.every(({ ride, date }) => keepsDayRules(ride, date, athlete, rules)) &&
    (apart || !rules.hardDaySpacing)
  );
}

const weekday = fc.constantFrom(
  1 as const,
  2 as const,
  3 as const,
  4 as const,
  5 as const,
  6 as const,
  7 as const,
);
const rule: fc.Arbitrary<AthleteRule> = fc.oneof(
  fc.record({ kind: fc.constant("weekday-blocked" as const), weekday }),
  fc.record({ kind: fc.constant("weekday-without-hard" as const), weekday }),
  fc.record({
    kind: fc.constant("weekday-minutes" as const),
    weekday,
    minutes: fc.constantFrom(30, 60, 90),
  }),
);
const rideToPlace = fc.record({ hard: fc.boolean(), minutes: fc.constantFrom(30, 60, 90) });
const smallWeek = fc.record({
  rides: fc.array(rideToPlace, { maxLength: 3 }),
  dated: fc.option(weekday, { nil: null }),
});

function planFrom(
  weeks: readonly { rides: readonly { hard: boolean; minutes: number }[]; dated: number | null }[],
) {
  const written = writtenPlan(
    "Small",
    weeks.map(() => ({ rides: [] })),
  );
  return {
    ...written,
    weeks: written.weeks.map((week, index): ScorecardPlan["weeks"][number] => {
      const { rides, dated } = weeks[index];
      const ride = (
        hard: boolean,
        minutes: number,
        date: string | null,
        id: string,
      ): PlanSession => ({
        id,
        name: "Ride",
        role: "training",
        date,
        minutes,
        steps: steps(hard ? 95 : 60, minutes),
        statedEffort: null,
        claimedPurpose: null,
      });
      const date = dated === null ? [] : [openDaysOf(week, SOUND_ATHLETE, null)[dated - 1]];
      return {
        ...week,
        sessions: [
          ...date.map((day) => ride(true, 60, day, `${index}-dated`)),
          ...rides.map(({ hard, minutes }, each) => ride(hard, minutes, null, `${index}-${each}`)),
        ],
      };
    }),
  };
}

function everyRideHasADay(plan: ScorecardPlan, athlete: AthleteCard): boolean {
  return plan.weeks.every(
    (week) =>
      week.sessions.filter(({ date }) => date === null).length <=
      openDaysOf(week, athlete, null).length,
  );
}

const smallPlan = fc.record({
  weeks: fc.array(smallWeek, { minLength: 1, maxLength: 2 }),
  rules: fc
    .record({
      open: fc.subarray([1, 2, 3, 4, 5, 6, 7], { minLength: 2 }),
      some: fc.array(rule, { maxLength: 7 }),
    })
    .map(({ open, some }) => [...openOnly(...open), ...some]),
});

describe("the search for days", () => {
  it(
    "agrees with trying every choice of days, for each rule and for all of them",
    () => {
      let impossible = 0;
      fc.assert(
        fc.property(smallPlan, ({ weeks, rules }) => {
          const plan = planFrom(weeks);
          const athlete = { ...SOUND_ATHLETE, ...FLEXIBLE, rules };
          fc.pre(everyRideHasADay(plan, athlete));
          for (const each of RULE_SETS) {
            const found = weeksWithoutPlacement(plan, athlete, PROVISIONAL_THRESHOLDS, each);
            if (found.length > 0) impossible += 1;
            expect(found.length === 0).toBe(someChoiceEnds("kept", plan, athlete, each));
          }
        }),
        { seed: 20261228, numRuns: 4000 },
      );
      expect(impossible).toBeGreaterThan(200);
    },
    HANG_LIMIT_MS,
  );

  it(
    "gives each check its answer: every choice works, none does, or it depends on the day",
    () => {
      const seen = new Map<string, number>();
      fc.assert(
        fc.property(smallPlan, ({ weeks, rules }) => {
          const plan = planFrom(weeks.map((week) => ({ ...week, rides: week.rides.slice(0, 2) })));
          const athlete = { ...SOUND_ATHLETE, ...FLEXIBLE, rules };
          fc.pre(everyRideHasADay(plan, athlete));
          for (const [id, each] of CHECKED_RULES) {
            const canBeKept =
              datedRidesKeep(plan, athlete, each) && someChoiceEnds("kept", plan, athlete, each);
            const expected = !canBeKept
              ? "fail"
              : someChoiceEnds("broken", plan, athlete, each)
                ? "not-measurable"
                : "pass";
            const { result } = outcomeOf(id, plan, athlete);
            expect(result === "not-applicable" ? "pass" : result, id).toBe(expected);
            seen.set(`${id} ${expected}`, (seen.get(`${id} ${expected}`) ?? 0) + 1);
          }
        }),
        { seed: 20261228, numRuns: 2500 },
      );
      expect(seen.size).toBe(9);
      expect(Math.min(...seen.values())).toBeGreaterThanOrEqual(20);
    },
    HANG_LIMIT_MS,
  );
});
