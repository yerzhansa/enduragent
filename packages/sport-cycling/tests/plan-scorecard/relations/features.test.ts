import { describe, expect, it } from "vitest";
import {
  GROUP_RIDE_TIME,
  GROUP_RIDES_ON_THEIR_DAY,
  HARD_SESSIONS,
  leastStep,
  LONGEST_EFFORT,
  LONGEST_RIDE,
  missingFor,
  type PlanFeature,
} from "../../../src/plan-scorecard/relations/features.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { hardRide, SOUND_ATHLETE } from "../plans/sound-plan.js";
import {
  at,
  easyRide,
  effort,
  eventRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  writtenPlan,
} from "../plans/written-plan.js";

const CLUB = { ...hardRide(THURSDAY), role: "group-ride" as const };
const LONG_CLUB = { ...easyRide(SATURDAY, 100), role: "group-ride" as const };
const PLAN = writtenPlan("One week", [
  { rides: [hardRide(TUESDAY), CLUB, LONG_CLUB, eventRide(SUNDAY, "Event", 300)] },
]);
const CARD = {
  ...SOUND_ATHLETE,
  rules: [{ kind: "group-ride", weekday: THURSDAY, minutes: 60, effort: "hard" }] as const,
};
const inTheWeek = (feature: PlanFeature, plan = PLAN) =>
  feature.inWeek(plan.weeks[0], CARD, PROVISIONAL_THRESHOLDS);

describe("what the pair rules read from a week", () => {
  it("does not take the event for the longest ride", () => {
    expect(inTheWeek(LONGEST_RIDE)).toBe(100);
  });

  it("does not take a hard group ride for the longest effort of the training", () => {
    const longClub = { ...CLUB, steps: [effort(50, at(95))] };
    const plan = writtenPlan("One week", [{ rides: [hardRide(TUESDAY), longClub] }]);
    expect(inTheWeek(LONGEST_EFFORT, plan)).toBe(10);
  });

  it("adds up the group rides alone, and counts those on the athlete's day", () => {
    expect(inTheWeek(GROUP_RIDE_TIME)).toBe(CLUB.minutes + LONG_CLUB.minutes);
    expect(inTheWeek(GROUP_RIDES_ON_THEIR_DAY)).toBe(1);
  });
});

describe("a ride of unknown effort", () => {
  it("is missing for the number of hard rides, but not for the length of a ride", () => {
    const unknown = { ...easyRide(TUESDAY, 60), steps: null };
    const plans = [writtenPlan("Unknown", [{ rides: [unknown] }])];
    expect(missingFor(LONGEST_RIDE, plans, PROVISIONAL_THRESHOLDS)).toBeNull();
    expect(missingFor(HARD_SESSIONS, plans, PROVISIONAL_THRESHOLDS)).toBe(
      "the effort of a ride that has no steps",
    );
  });
});

describe("the least step that counts as a reaction", () => {
  it("is one session, but a share of the minutes or of the load", () => {
    const step = (unit: "sessions" | "minutes" | "load") =>
      leastStep(unit, 400, PROVISIONAL_THRESHOLDS);
    expect([step("sessions"), step("minutes"), step("load")]).toEqual([1, 20, 20]);
  });
});
