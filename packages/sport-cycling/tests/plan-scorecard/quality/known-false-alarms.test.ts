import { describe, expect, it } from "vitest";
import { KNOWN_FALSE_ALARMS } from "../../../src/plan-scorecard/quality/known-false-alarms.js";
import { inWeeks, lasting, planned } from "../faults/fault.js";
import {
  easyRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  type WrittenPlan,
} from "../plans/written-plan.js";
import { intervals, resultOf, riders, upTo, upToOn } from "./run-check.js";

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

const PLANS = [weekWithABlock(), sameShortDays(), shortWeekBeforeTheEasierWeek()];

describe("checks that fail a plan that is not at fault", () => {
  it.each(KNOWN_FALSE_ALARMS.map((alarm, index) => ({ ...alarm, plan: PLANS[index] })))(
    "$situation",
    ({ checkIds, plan }) => {
      expect(checkIds.filter((id) => !resultOf(id, plan).startsWith("fail"))).toEqual([]);
    },
  );

  it("have one plan each", () => {
    expect(PLANS).toHaveLength(KNOWN_FALSE_ALARMS.length);
  });
});
