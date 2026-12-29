import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { datesOf, dateAfter, weekdayOf } from "../../../src/plan-scorecard/civil-date.js";
import { hardBlockedBy } from "../../../src/plan-scorecard/day-limits.js";
import type { Weekday } from "../../../src/plan-scorecard/plan.js";
import { PROMISE_CHECKS } from "../../../src/plan-scorecard/promises/index.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import { roomIn, roomInAWeek, roomOfDays } from "../../../src/plan-scorecard/quality/room.js";
import { RULE_CONFLICTS } from "../../../src/plan-scorecard/quality/rule-conflicts.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import {
  at,
  easyRide,
  effort,
  eventRide,
  keyRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  type WrittenPlan,
  type WrittenRide,
} from "../plans/written-plan.js";
import {
  groupRide,
  groupRideRule,
  intervals,
  loadOfTheFirstWeek,
  resultOf,
  riders,
  upToOn,
} from "./run-check.js";

const { intensity, promises, quality, structure } = PROVISIONAL_THRESHOLDS;
const FIRST_WEEK = { start: "1999-01-04", end: "1999-01-10" };

const focusFor = (weeks: number) => ({ kind: "focus", focus: "general", weeks }) as const;
const onDays = (...weekdays: readonly Weekday[]) => ({ kind: "chosen", weekdays }) as const;
const total = (minutes: readonly number[]) => minutes.reduce((sum, each) => sum + each, 0);

const brokenPromisesOf = ({ plan, athlete }: WrittenPlan) =>
  PROMISE_CHECKS.filter(
    (check) => check.run(plan, athlete, PROVISIONAL_THRESHOLDS).result === "fail",
  ).map(({ id }) => id);

const failingChecksOf = ({ plan, athlete }: WrittenPlan) =>
  QUALITY_CHECKS.filter(
    (check) => check.run(plan, athlete, PROVISIONAL_THRESHOLDS).result === "fail",
  ).map(({ id }) => id);

const roomInTheFirstWeek = (athlete: AthleteCard) =>
  roomIn(FIRST_WEEK, athlete, PROVISIONAL_THRESHOLDS);

const ownMinutesOf = (athlete: AthleteCard) =>
  total(roomInTheFirstWeek(athlete).groupRides.map(({ minutes }) => minutes));

function fewestMinutesOfTheFirstWeek(athlete: AthleteCard): number {
  const { roomPerDay } = roomOfDays(FIRST_WEEK, athlete, PROVISIONAL_THRESHOLDS);
  const whenItIsFull = (roomInAWeek(roomPerDay, athlete) * quality.atHoursLimitFrom.value) / 100;
  const { recentWeeklyMinutes = 0 } = athlete;
  return Math.min((recentWeeklyMinutes * quality.firstWeekFrom.value) / 100, whenItIsFull);
}

function mostMinutesOfTheFirstWeek({
  recentWeeklyMinutes = 0,
  longestRecentRideMinutes = Number.POSITIVE_INFINITY,
  ...athlete
}: AthleteCard): number {
  const mostPerRide = (longestRecentRideMinutes * quality.longRideStartUpTo.value) / 100;
  const { freeDays, groupRides } = roomInTheFirstWeek(athlete);
  return Math.min(
    (recentWeeklyMinutes * quality.firstWeekUpTo.value) / 100,
    total(groupRides.map(({ minutes }) => minutes)) +
      total(freeDays.map(({ minutes }) => Math.min(minutes, mostPerRide))),
  );
}

function hardMinutesAskedFor(minutesAWeek: number): number {
  const mostEasy =
    minutesAWeek > quality.manyHoursAbove.value
      ? quality.easyShareManyHoursUpTo.value
      : minutesAWeek >= quality.someHoursFrom.value
        ? quality.easyShareSomeHoursUpTo.value
        : quality.easyShareFewHoursUpTo.value;
  return (minutesAWeek * (100 - mostEasy)) / 100;
}

function hardMinutesEndBelow(athlete: AthleteCard, minutesAWeek: number): number {
  const { freeDays, groupRides } = roomInTheFirstWeek(athlete);
  const mayBeHard = freeDays.filter(({ date }) => hardBlockedBy(athlete, date) === null);
  const hardDays = mayBeHard
    .map(({ minutes }) => minutes)
    .sort((left, right) => right - left)
    .slice(0, athlete.maxHardSessionsPerWeek ?? freeDays.length);
  const easyRides = freeDays.length + groupRides.length - hardDays.length;
  const planned = Math.min(total(hardDays), minutesAWeek - ownMinutesOf(athlete));
  return planned + easyRides * intensity.hardSessionMinutes.value;
}

function fewestMinutesPerLoadingWeek(athlete: AthleteCard): number {
  const weeks = athlete.goal.kind === "focus" ? athlete.goal.weeks : Number.POSITIVE_INFINITY;
  expect(weeks).toBeLessThanOrEqual(structure.mostLightWeeksInARow.value + 1);
  const keeps = 1 - structure.lightWeekBelowLoading.value / 100;
  const { recentWeeklyMinutes } = athlete;
  const first = recentWeeklyMinutes === undefined ? 0 : fewestMinutesOfTheFirstWeek(athlete);
  const lightest = Array.from({ length: weeks }, (_, index) => first * keeps ** index);
  return Math.max(ownMinutesOf(athlete), total(lightest) / weeks);
}

function hasNoShareOfHardWork(athlete: AthleteCard): boolean {
  const fewest = fewestMinutesPerLoadingWeek(athlete);
  const { weeklyMinutesLimit: most } = athlete;
  const averages = Array.from(
    { length: Math.floor((most - fewest) * 10) + 1 },
    (_, index) => fewest + index / 10,
  );
  return [...averages, most].every(
    (minutes) => hardMinutesEndBelow(athlete, minutes) <= hardMinutesAskedFor(minutes),
  );
}

const cannotReachTheFirstWeek = (athlete: AthleteCard): boolean =>
  mostMinutesOfTheFirstWeek(athlete) < fewestMinutesOfTheFirstWeek(athlete);

const hardFor = (minutes: number, percent: number): WrittenRide =>
  keyRide(TUESDAY, `${minutes} min at ${percent}%`, [effort(minutes, at(percent))], {
    warmUp: 0,
    coolDown: 0,
  });

const easyWithABurst = (weekday: Weekday, minutes: number): WrittenRide => ({
  ...easyRide(weekday, minutes),
  steps: [effort(7, at(80)), effort(minutes - 7, at(65))],
});

function oneShortHardRide(tuesday: number): WrittenPlan {
  const week = (percent: number, minutes: number) => [
    hardFor(tuesday, percent),
    easyWithABurst(SATURDAY, 150),
    easyWithABurst(SUNDAY, minutes - 150 - tuesday),
  ];
  const easierWeek = [hardFor(30, 76), easyRide(SATURDAY, 90), easyRide(SUNDAY, 120)];
  return riders([week(80, 391), week(83, 396), week(86, 401), easierWeek], {
    weeklyMinutesLimit: 490,
    recentWeeklyMinutes: 460,
    goal: focusFor(4),
    maxHardSessionsPerWeek: 1,
    rideDays: onDays(TUESDAY, SATURDAY, SUNDAY),
    rules: [
      upToOn(TUESDAY, tuesday),
      { kind: "weekday-without-hard", weekday: SATURDAY },
      { kind: "weekday-without-hard", weekday: SUNDAY },
    ],
  });
}

const hourLongTest = (weekday: Weekday): WrittenRide => {
  const allOut = [effort(5, at(50)), effort(20, { kind: "all-out" })];
  return keyRide(weekday, "FTP test", allOut, { warmUp: 20, coolDown: 15 }, "fitness-test");
};

const testBefore = (event: Weekday, test: Weekday, week = 1): WrittenPlan => {
  const ridesOn = (number: number, minutes: Readonly<Partial<Record<Weekday, number>>>) => {
    const rides = Object.entries(minutes).map(([day, each]) =>
      easyRide(Number(day) as Weekday, each),
    );
    return number === week
      ? [...rides.filter((ride) => ride.weekday !== test), hourLongTest(test)]
      : rides;
  };
  return riders(
    [
      ridesOn(1, { [SUNDAY]: 40 }),
      [...ridesOn(2, { [TUESDAY]: 30, [THURSDAY]: 30 }), eventRide(event, "Synthetic Race", 120)],
    ],
    {
      testFirst: true,
      goal: { kind: "event", date: dateAfter("1999-01-11", event - 1) },
      eventType: "criterium",
      rules: [{ kind: "dates-without-hard", from: "1999-01-04", to: "1999-01-06" }],
    },
  );
};

const TEST_PROMISES = ["fitness-test-first", "days-without-hard"];

function hasNoDayForTheTest(event: Weekday): boolean {
  const days = [1, 2].flatMap((week) =>
    datesOf(FIRST_WEEK).map((date) => ({ week, weekday: weekdayOf(date) })),
  );
  return days
    .filter(({ week, weekday }) => week === 1 || weekday !== event)
    .map(({ week, weekday }) => testBefore(event, weekday, week))
    .every(
      (written) =>
        brokenPromisesOf(written).some((id) => TEST_PROMISES.includes(id)) ||
        failingChecksOf(written).includes("no-test-before-event"),
    );
}

const testOnTheOnlyDay = (recentWeeklyMinutes: number): WrittenPlan =>
  riders(
    [
      [hourLongTest(SUNDAY)],
      [intervals(4, 6, 102, SUNDAY)],
      [intervals(4, 6, 105, SUNDAY)],
      [easyRide(SUNDAY, 40)],
    ],
    {
      testFirst: true,
      rideDays: onDays(SUNDAY),
      recentWeeklyMinutes,
      goal: focusFor(4),
      maxHardSessionsPerWeek: 1,
    },
  );

const onlySunday = (recentWeeklyMinutes: number): WrittenPlan =>
  riders(
    [132, 146, 161, 110].map((minutes) => [easyRide(SUNDAY, minutes)]),
    {
      rideDays: onDays(SUNDAY),
      recentWeeklyMinutes,
      longestRecentRideMinutes: 120,
      goal: focusFor(4),
      maxHardSessionsPerWeek: 0,
    },
  );

const onlyGroupRides = (recentWeeklyMinutes: number): WrittenPlan => {
  const week = [groupRide(TUESDAY, 100), groupRide(SATURDAY, 100)];
  return riders([week, week, week, week], {
    recentWeeklyMinutes,
    goal: focusFor(4),
    maxHardSessionsPerWeek: 0,
    rideDays: onDays(SUNDAY),
    rules: [groupRideRule(TUESDAY, 100), groupRideRule(SATURDAY, 100)],
  });
};

const besideTwoGroupRides = (weeklyMinutesLimit: number): WrittenPlan => {
  const week = (percent: number) => [
    hardFor(weeklyMinutesLimit - 300, percent),
    groupRide(SATURDAY, 150),
    groupRide(SUNDAY, 150),
  ];
  return riders([week(80), week(83), week(86)], {
    weeklyMinutesLimit,
    goal: focusFor(3),
    rideDays: onDays(TUESDAY),
    rules: [groupRideRule(SATURDAY, 150), groupRideRule(SUNDAY, 150)],
  });
};

const afterWeeksLikeTheFirst = ({ plan, athlete }: WrittenPlan): WrittenPlan => ({
  plan,
  athlete: { ...athlete, recentWeeklyLoad: loadOfTheFirstWeek(plan) },
});

interface Proof {
  readonly inside: WrittenPlan;
  readonly outside: WrittenPlan;
  readonly isImpossible: (written: WrittenPlan) => boolean;
}

const PROOFS: Readonly<Record<string, Proof>> = {
  "one-short-hard-ride": {
    inside: oneShortHardRide(33),
    outside: oneShortHardRide(46),
    isImpossible: ({ athlete }) => hasNoShareOfHardWork(athlete),
  },
  "test-close-to-the-event": {
    inside: testBefore(SATURDAY, THURSDAY),
    outside: testBefore(SUNDAY, THURSDAY),
    isImpossible: ({ athlete }) =>
      athlete.goal.kind === "event" && hasNoDayForTheTest(weekdayOf(athlete.goal.date)),
  },
  "test-on-the-only-day": {
    inside: testOnTheOnlyDay(71),
    outside: testOnTheOnlyDay(70),
    isImpossible: ({ athlete }) =>
      roomInTheFirstWeek(athlete).freeDays.length === 1 &&
      promises.fitnessTestMinutes.value < fewestMinutesOfTheFirstWeek(athlete),
  },
  "fewer-riding-days-than-before": {
    inside: onlySunday(156),
    outside: onlySunday(155),
    isImpossible: ({ athlete }) => cannotReachTheFirstWeek(athlete),
  },
  "own-rides-above-recent-minutes": {
    inside: onlyGroupRides(181),
    outside: onlyGroupRides(182),
    isImpossible: ({ athlete }) => mostMinutesOfTheFirstWeek(athlete) < ownMinutesOf(athlete),
  },
  "own-easy-rides-fill-the-week": {
    inside: besideTwoGroupRides(355),
    outside: besideTwoGroupRides(360),
    isImpossible: ({ athlete }) => hasNoShareOfHardWork(athlete),
  },
};

describe("two rules that no plan of some athletes can keep", () => {
  it.each(RULE_CONFLICTS)("$id: no plan can pass", ({ id, checkId }) => {
    const { inside, isImpossible } = PROOFS[id];
    expect(isImpossible(inside)).toBe(true);
    expect(brokenPromisesOf(inside)).toEqual([]);
    expect(resultOf(checkId, inside)).toMatch(/^fail/u);
  });

  it.each(RULE_CONFLICTS)("$id: a plan passes everything one step outside", ({ id, checkId }) => {
    const { isImpossible } = PROOFS[id];
    const outside = afterWeeksLikeTheFirst(PROOFS[id].outside);
    expect(isImpossible(outside)).toBe(false);
    expect(resultOf(checkId, outside)).toBe("pass");
    expect(brokenPromisesOf(outside)).toEqual([]);
    expect(failingChecksOf(outside)).toEqual([]);
  });

  it("have one proof each, and name rules that exist", () => {
    const rules = [...PROMISE_CHECKS, ...QUALITY_CHECKS].map(({ id }) => id);
    expect(Object.keys(PROOFS)).toEqual(RULE_CONFLICTS.map(({ id }) => id));
    for (const { checkId, against } of RULE_CONFLICTS)
      expect(rules).toEqual(expect.arrayContaining([checkId, against]));
  });

  it("hold for own group rides because a week never has so many rides that one may be left out", () => {
    const withGroupRides = Object.values(PROOFS)
      .map(({ inside }) => roomInTheFirstWeek(inside.athlete))
      .filter(({ groupRides }) => groupRides.length > 0);
    expect(withGroupRides).toHaveLength(2);
    for (const { freeDays, groupRides } of withGroupRides)
      expect(freeDays.length + groupRides.length).toBeLessThan(promises.mostRidesPerWeek.value);
  });
});
