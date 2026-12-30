import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import type { Weekday } from "../../../src/plan-scorecard/plan.js";
import {
  easyRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  type WrittenRide,
} from "../plans/written-plan.js";
import {
  daysOff,
  groupRide,
  groupRideRule,
  intervals,
  long,
  resultOf,
  riders,
  upToOn,
} from "./run-check.js";

const times = <Item>(count: number, item: Item): Item[] =>
  Array.from({ length: count }, () => item);

const SATURDAY_CLUB = groupRideRule(SATURDAY, 120);
const SHORT_DAYS = [upToOn(TUESDAY, 75), upToOn(THURSDAY, 60)];

const sixWeeks = (saturdayMinutes: number, rules: readonly AthleteRule[]) =>
  resultOf(
    "recovery-weeks-exist",
    riders(
      times(6, [
        easyRide(TUESDAY, 75),
        easyRide(THURSDAY, 60),
        groupRide(SATURDAY, saturdayMinutes),
        intervals(1, 10, 91, SUNDAY),
      ]),
      { weeklyMinutesLimit: 360, longestRideMinutes: 240, rules: [...rules, upToOn(SUNDAY, 40)] },
    ),
  );

describe("the day of an own group ride", () => {
  it("holds no more than that ride, so a week that uses every day is full", () => {
    const rideDaysOnly = [...SHORT_DAYS, upToOn(WEDNESDAY, 0)];
    expect(sixWeeks(120, [SATURDAY_CLUB, ...rideDaysOnly])).toBe("pass");
    expect(sixWeeks(120, [SATURDAY_CLUB, upToOn(TUESDAY, 75), upToOn(WEDNESDAY, 0)])).toBe(
      "fail 4",
    );
  });

  it("holds the longer of two group rides", () => {
    const rideDaysOnly = [...SHORT_DAYS, upToOn(WEDNESDAY, 0)];
    const shorter = groupRideRule(SATURDAY, 60);
    expect(sixWeeks(60, [shorter, ...rideDaysOnly])).toBe("pass");
    expect(sixWeeks(60, [shorter, SATURDAY_CLUB, ...rideDaysOnly])).toBe("fail 4");
  });

  it("does not take the long ride of a day off", () => {
    const usual = [
      intervals(3, 12, 91),
      easyRide(THURSDAY, 60),
      groupRide(SATURDAY, 75),
      long(150),
    ];
    const withoutSunday = [
      intervals(3, 13, 91),
      easyRide(WEDNESDAY, 105),
      easyRide(THURSDAY, 60),
      groupRide(SATURDAY, 75),
    ];
    const weekdays = [TUESDAY, WEDNESDAY, THURSDAY].map((day) => upToOn(day as Weekday, 105));
    const rises = (...more: readonly AthleteRule[]) =>
      resultOf(
        "load-rises",
        riders([usual, withoutSunday], {
          rules: [groupRideRule(SATURDAY, 75), ...weekdays, ...more],
        }),
      );
    expect(rises(daysOff("1999-01-17"))).not.toMatch(/^fail/u);
    expect(rises()).toBe("fail 2");
  });
});

describe("own group rides that fill the week", () => {
  const typesWith = (rides: readonly (readonly [Weekday, number])[], card: Partial<AthleteCard>) =>
    resultOf(
      "hard-session-types",
      riders(
        times(
          8,
          rides.map(([day, minutes]): WrittenRide => groupRide(day, minutes)),
        ),
        {
          rideDays: { kind: "flexible" },
          rules: rides.map(([day, minutes]) => groupRideRule(day, minutes)),
          ...card,
        },
      ),
    );
  const THREE = [
    [TUESDAY, 120],
    [THURSDAY, 120],
    [SATURDAY, 120],
  ] as const;

  it("leave no place for a hard ride when they use all the hours", () => {
    expect(typesWith(THREE, { weeklyMinutesLimit: 360 })).toBe("not-applicable");
    expect(typesWith(THREE, { weeklyMinutesLimit: 367 })).toBe("not-applicable");
    expect(typesWith(THREE, { weeklyMinutesLimit: 368 })).toBe("fail plan");
  });

  it("leave no place for a hard ride when they use all the rides of a week", () => {
    const days = [1, 2, 3, 4, 6] as const;
    const hourOn = (count: number) => days.slice(0, count).map((day) => [day, 60] as const);
    expect(typesWith(hourOn(5), {})).toBe("not-applicable");
    expect(typesWith(hourOn(4), {})).toBe("fail plan");
  });

  it("leave a planned long ride the hours that are left", () => {
    const week = [groupRide(TUESDAY, 120), groupRide(THURSDAY, 60), long(120)];
    const growth = (weeklyMinutesLimit: number) =>
      resultOf(
        "long-ride-grows",
        riders([week, week], {
          weeklyMinutesLimit,
          goal: { kind: "focus", focus: "endurance", weeks: 2 },
          rules: [groupRideRule(TUESDAY, 120), groupRideRule(THURSDAY, 60)],
        }),
      );
    expect(growth(300)).toBe("not-applicable");
    expect(growth(400)).toBe("fail 2");
  });
});
