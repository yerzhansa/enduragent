import { describe, expect, it } from "vitest";
import { KNOWN_FALSE_ALARMS } from "../../../src/plan-scorecard/quality/known-false-alarms.js";
import { PROMISE_CHECKS } from "../../../src/plan-scorecard/promises/index.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { inWeeks, lasting, planned } from "../faults/fault.js";
import {
  easyRide,
  eventRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  type WrittenPlan,
} from "../plans/written-plan.js";
import { daysOff, intervals, resultOf, riders, upTo, upToOn } from "./run-check.js";

const MONDAY = 1;
const FRIDAY = 5;

const focusFor = (weeks: number) => ({ kind: "focus", focus: "general", weeks }) as const;

const weekWithABlock = (): WrittenPlan => {
  const usual = [intervals(3, 12, 91, WEDNESDAY), easyRide(FRIDAY, 90), easyRide(SUNDAY, 150)];
  const block = [MONDAY, WEDNESDAY, FRIDAY, SUNDAY] as const;
  const easier = [easyRide(WEDNESDAY, 60), easyRide(SUNDAY, 90)];
  return riders([usual, usual, block.map((day) => intervals(3, 12, 91, day)), easier], {
    rideDays: { kind: "chosen", weekdays: block },
    goal: focusFor(4),
  });
};

const sameShortDays = (): WrittenPlan => {
  const days = [TUESDAY, THURSDAY, SATURDAY] as const;
  const weekOf = (minutes: number) => days.map((day) => easyRide(day, minutes));
  return riders([weekOf(60), weekOf(60), weekOf(60), weekOf(40)], {
    weeklyMinutesLimit: 180,
    goal: focusFor(4),
    maxHardSessionsPerWeek: 0,
    rideDays: { kind: "chosen", weekdays: days },
    rules: days.map((weekday) => upToOn(weekday, 60)),
  });
};

const shortWeekBeforeTheEasierWeek = (): WrittenPlan => {
  const limit = upTo(75, "1999-01-18", "1999-01-24");
  const shorter = inWeeks([3], (week) => ({
    ...week,
    sessions: week.sessions.map((ride) => (ride.minutes > 75 ? lasting(ride, 75) : ride)),
  }));
  return planned(shorter, { rules: [limit] });
};

const startBelowTheLastDose = (): WrittenPlan => {
  const week = (minutes: number, longRide: number) => [
    intervals(3, minutes, 91),
    easyRide(SUNDAY, longRide),
  ];
  const easier = [easyRide(SATURDAY, 60), easyRide(SUNDAY, 80)];
  return riders([
    week(10, 150),
    week(12, 160),
    week(14, 170),
    easier,
    week(12, 160),
    week(14, 170),
    week(16, 180),
    easier,
  ]);
};

const ultraInTwoWeeks = (): WrittenPlan =>
  riders(
    [
      [intervals(3, 12, 91), easyRide(SATURDAY, 90), easyRide(SUNDAY, 180)],
      [easyRide(TUESDAY, 60), easyRide(THURSDAY, 60), eventRide(SUNDAY, "Synthetic Ultra", 360)],
    ],
    { goal: { kind: "event", date: "1999-01-17" }, eventType: "ultra" },
  );

const noHardRidingAtFirst = (): WrittenPlan => {
  const allEasy = (longRide: number) => [
    easyRide(TUESDAY, 80),
    easyRide(SATURDAY, 70),
    easyRide(SUNDAY, longRide),
  ];
  return riders(
    [
      allEasy(150),
      allEasy(158),
      allEasy(166),
      [easyRide(SATURDAY, 70), easyRide(SUNDAY, 100)],
      [intervals(4, 15, 91), easyRide(SATURDAY, 60), easyRide(SUNDAY, 160)],
    ],
    { rules: [{ kind: "dates-without-hard", from: null, to: "1999-01-31" }] },
  );
};

const hardRidesOnlyInEasierWeeks = (): WrittenPlan => {
  const loading = [150, 160, 170].map((longRide) => [
    easyRide(TUESDAY, 80),
    easyRide(SATURDAY, 70),
    easyRide(SUNDAY, longRide),
  ]);
  const easier = [easyRide(SATURDAY, 70), easyRide(SUNDAY, 100)];
  return riders([...loading, easier, ...loading, easier], {
    rules: [
      { kind: "dates-without-hard", from: "1999-01-04", to: "1999-01-24" },
      { kind: "dates-without-hard", from: "1999-02-01", to: "1999-02-21" },
    ],
  });
};

const mostWeeksOff = (): WrittenPlan => {
  const week = (minutes: number, longRide: number) => [
    intervals(3, minutes, 91),
    easyRide(SUNDAY, longRide),
  ];
  return riders([week(12, 120), week(14, 130), week(16, 140), [], [], [], [], []], {
    rules: [daysOff("1999-01-25", "1999-02-28")],
  });
};

const PLANS: Readonly<Record<string, WrittenPlan>> = {
  "block-week-on-purpose": weekWithABlock(),
  "same-full-days": sameShortDays(),
  "easier-week-after-a-cut-week": shortWeekBeforeTheEasierWeek(),
  "block-that-starts-below-the-last-dose": startBelowTheLastDose(),
  "ultra-in-two-weeks": ultraInTwoWeeks(),
  "weeks-in-which-hard-riding-is-forbidden": noHardRidingAtFirst(),
  "hard-rides-fit-only-outside-loading-weeks": hardRidesOnlyInEasierWeeks(),
  "few-loading-weeks": mostWeeksOff(),
};

describe("checks that fail a plan that is not at fault", () => {
  it.each(KNOWN_FALSE_ALARMS)("$situation", ({ id, checkIds }) => {
    const passing = checkIds.filter((checkId) => !resultOf(checkId, PLANS[id]).startsWith("fail"));
    expect(passing).toEqual([]);
  });

  it.each(KNOWN_FALSE_ALARMS)("keeps every promise: $situation", ({ id }) => {
    const { plan, athlete } = PLANS[id];
    const broken = PROMISE_CHECKS.filter(
      (check) => check.run(plan, athlete, PROVISIONAL_THRESHOLDS).result === "fail",
    );
    expect(broken.map((check) => check.id)).toEqual([]);
  });

  it("have one plan each, and are no safety checks", () => {
    expect(Object.keys(PLANS)).toEqual(KNOWN_FALSE_ALARMS.map(({ id }) => id));
    const safety = QUALITY_CHECKS.filter((check) => check.safety).map(({ id }) => id);
    const listed = KNOWN_FALSE_ALARMS.flatMap(({ checkIds }) => checkIds);
    expect(listed.filter((id) => safety.includes(id))).toEqual([]);
  });
});
