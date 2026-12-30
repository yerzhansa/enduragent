import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../src/plan-scorecard/athlete.js";
import type { PlanSession, ScorecardPlan } from "../../src/plan-scorecard/plan.js";
import { outcomeOf, textsOf } from "./check-outcome.js";
import {
  FITNESS_TEST,
  rideAdded,
  rideChanged,
  SOUND_PLAN,
  startedLater,
  testedIn,
  weekChanged,
} from "./plans/sound-plan.js";
import { SUNDAY, THURSDAY, TUESDAY } from "./plans/written-plan.js";

const MONDAY = 1;
const FLEXIBLE = { rideDays: { kind: "flexible" } } as const;

const check = (plan: ScorecardPlan, athlete: Partial<AthleteCard> = {}) =>
  outcomeOf("fitness-test-first", plan, { testFirst: true, ...athlete });

function firstDayUnder(athlete: Partial<AthleteCard>, plan = SOUND_PLAN): string {
  const [text] = textsOf(check(plan, athlete));
  return /and (\S+) can hold it/u.exec(text)?.[1] ?? text;
}

const until = (to: string): AthleteRule => ({ kind: "dates-without-hard", from: null, to });

describe("the first day that can hold the fitness test", () => {
  it.each<[string, Partial<AthleteCard>, string]>([
    ["the first ride day", {}, "1999-01-05"],
    ["the first day of a flexible week", FLEXIBLE, "1999-01-04"],
    ["after days without hard riding", { rules: [until("1999-01-05")] }, "1999-01-07"],
    [
      "not on a weekday without hard riding",
      { rules: [{ kind: "weekday-without-hard", weekday: TUESDAY }] },
      "1999-01-07",
    ],
    [
      "not on a day with less than 60 minutes",
      { rules: [{ kind: "weekday-minutes", weekday: TUESDAY, minutes: 59 }] },
      "1999-01-07",
    ],
    [
      "on a day with exactly 60 minutes",
      { rules: [{ kind: "weekday-minutes", weekday: TUESDAY, minutes: 60 }] },
      "1999-01-05",
    ],
    [
      "after time off",
      { rules: [{ kind: "dates-blocked", from: "1999-01-04", to: "1999-01-10" }] },
      "1999-01-12",
    ],
    ["with exactly 60 minutes a week", { weeklyMinutesLimit: 60 }, "1999-01-05"],
    ["none in a week of 59 minutes", { weeklyMinutesLimit: 59 }, "not-applicable"],
    ["none when the longest ride is 59 minutes", { longestRideMinutes: 59 }, "not-applicable"],
    [
      "none when the longest ride is 59 minutes, although each day allows 90",
      {
        longestRideMinutes: 59,
        rules: [{ kind: "dates-minutes", from: null, to: null, minutes: 90 }],
      },
      "not-applicable",
    ],
    ["none without a day for hard riding", { rules: [until("1999-02-01")] }, "not-applicable"],
  ])("is %s", (_name, athlete, date) => {
    expect(firstDayUnder(athlete)).toBe(date);
  });

  it("is at least seven days before the event", () => {
    const event = (date: string, rules: AthleteRule[]) =>
      firstDayUnder({ ...FLEXIBLE, goal: { kind: "event", date }, rules });
    expect(event("1999-01-18", [until("1999-01-10")])).toBe("1999-01-11");
    expect(event("1999-01-17", [until("1999-01-10")])).toBe("not-applicable");
    expect(event("1999-01-04", [])).toBe("not-applicable");
  });

  const groupRide = (weekday: typeof TUESDAY | typeof THURSDAY, minutes = 60) => ({
    ride: { role: "group-ride", steps: null, statedEffort: "hard", minutes } as const,
    rule: { kind: "group-ride", weekday, minutes, effort: "hard" } as const,
  });

  it("is not the day of the athlete's own ride, nor next to a hard one", () => {
    const { ride, rule } = groupRide(TUESDAY);
    const plan = rideChanged(SOUND_PLAN, 1, TUESDAY, ride);
    expect(firstDayUnder({ ...FLEXIBLE, rules: [rule] }, plan)).toBe("1999-01-07");
    const easy = rideChanged(plan, 1, TUESDAY, { statedEffort: "easy" });
    expect(firstDayUnder({ ...FLEXIBLE, rules: [rule] }, easy)).toBe("1999-01-04");
    expect(firstDayUnder({ rules: [rule] }, easy)).toBe("1999-01-07");
  });

  it("is in a week with 60 minutes left beside the athlete's own rides", () => {
    const { ride, rule } = groupRide(THURSDAY);
    const plan = rideChanged(SOUND_PLAN, 1, THURSDAY, ride);
    const under = (weeklyMinutesLimit: number) =>
      firstDayUnder({ rules: [rule], weeklyMinutesLimit }, plan);
    expect([under(120), under(119)]).toEqual(["1999-01-05", "1999-01-12"]);
  });

  it("is not in a calendar week that already holds five rides", () => {
    const athlete = { ...FLEXIBLE, rules: [until("1999-01-12")] };
    const withMoreRidesOnMonday = (count: number) =>
      weekChanged(startedLater(SOUND_PLAN, 2), 1, ({ sessions }) => ({
        sessions: [
          ...sessions,
          ...Array.from({ length: count }, (_, index) => ({
            ...sessions[0],
            id: `more-${index}`,
            date: "1999-01-11",
          })),
        ],
      }));
    expect(firstDayUnder(athlete, withMoreRidesOnMonday(2))).toBe("1999-01-13");
    expect(firstDayUnder(athlete, withMoreRidesOnMonday(3))).toBe("1999-01-18");
  });

  it("is not in a week that the athlete's own five rides fill", () => {
    const firstDayBeside = (ownRides: number) => {
      const weekdays = ([2, 3, 4, 5, 6] as const).slice(0, ownRides);
      const plan = weekdays.reduce(
        (before, weekday) =>
          rideAdded(before, 1, weekday, {
            role: "group-ride",
            steps: null,
            statedEffort: "easy",
          }),
        weekChanged(SOUND_PLAN, 1, () => ({ sessions: [] })),
      );
      const rules = weekdays.map((weekday) => ({
        kind: "group-ride" as const,
        weekday,
        minutes: 30,
        effort: "easy" as const,
      }));
      return firstDayUnder({ ...FLEXIBLE, rules }, plan);
    };
    expect([4, 5].map(firstDayBeside)).toEqual(["1999-01-04", "1999-01-11"]);
  });
});

describe("the fitness test in the plan", () => {
  it("is on the first day that can hold it", () => {
    expect(check(testedIn(1)).result).toBe("pass");
    expect(textsOf(check(testedIn(2)))).toEqual([
      "Week 2, Fitness test on 1999-01-12: the fitness test is late, counted in days after 1999-01-05, the first day that can hold it; measured 7 days, expected at most 0 days (the app's promise in packages/sport-cycling/tests/ftp-test.test.ts).",
    ]);
  });

  it("is there once", () => {
    const twice = rideChanged(testedIn(1), 2, TUESDAY, FITNESS_TEST);
    expect(textsOf(check(twice))).toEqual([
      expect.stringContaining("did not ask for; measured 2 sessions, expected at most 1 session"),
    ]);
  });

  it.each([45, 90])("is whole, not %i minutes long", (minutes) => {
    const plan = rideChanged(SOUND_PLAN, 1, TUESDAY, { ...FITNESS_TEST, minutes });
    expect(textsOf(check(plan))).toEqual([
      expect.stringContaining(`measured ${minutes} minutes, expected exactly 60 minutes`),
    ]);
  });

  it("stays out of the last seven days before the event", () => {
    const goal = { kind: "event", date: "1999-01-31" } as const;
    const rules = [until("1999-01-24")];
    const on = (weekday: typeof MONDAY | typeof TUESDAY | typeof SUNDAY, week = 4) =>
      textsOf(check(rideAdded(SOUND_PLAN, week, weekday, FITNESS_TEST), { goal, rules }))[0];
    expect(on(MONDAY)).toContain("measured 6 days, expected at least 7 days");
    expect(on(SUNDAY, 3)).toBe("pass");
  });

  it("is known by its steps, not by its label", () => {
    const only = (change: Partial<PlanSession>) =>
      check(rideChanged(SOUND_PLAN, 1, TUESDAY, change)).result;
    expect(only({ ...FITNESS_TEST, role: "training", name: "Ride" })).toBe("pass");
    expect(only({ name: "Fitness test", role: "fitness-test" })).toBe("fail");
  });

  it("is only for the athlete who asked for it", () => {
    expect(textsOf(check(testedIn(1), { testFirst: false }))).toEqual([
      expect.stringContaining("did not ask for; measured 1 session, expected at most 0 sessions"),
    ]);
    expect(check(SOUND_PLAN, { testFirst: false }).result).toBe("pass");
  });

  it("cannot be judged without the athlete's wish or the day of the test", () => {
    expect(outcomeOf("fitness-test-first", SOUND_PLAN)).toEqual({
      result: "not-measurable",
      missing: "whether the athlete wants to test first",
    });
    const undated = rideChanged(SOUND_PLAN, 1, TUESDAY, { ...FITNESS_TEST, date: null });
    expect(check(undated)).toEqual({
      result: "not-measurable",
      missing: "the day of the fitness test",
    });
  });

  it("is left to the other promises when it is on an earlier day", () => {
    const athlete = { rules: [until("1999-01-08")] };
    expect(firstDayUnder(athlete)).toBe("1999-01-09");
    expect(check(testedIn(1), athlete).result).toBe("pass");
    expect(outcomeOf("days-without-hard", testedIn(1), athlete).result).toBe("fail");
  });
});
