import { describe, expect, it } from "vitest";
import {
  planDistance,
  TRAINING_PARTS,
  type PlanDistance,
  type TrainingPart,
} from "../../../src/plan-scorecard/distance/plan-distance.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { sampleAthletes } from "../athletes/random-athletes.js";
import {
  hardRide,
  rideChanged,
  SOUND_PLAN,
  startedLater,
  weekChanged,
  withoutDates,
  withoutRides,
} from "../plans/sound-plan.js";
import {
  at,
  easyRide,
  effort,
  eventRide,
  keyRide,
  SATURDAY,
  sets,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  writtenPlan,
} from "../plans/written-plan.js";
import { todaysPlanner } from "../relations/pair-run.js";

const apart = (left: ScorecardPlan, right: ScorecardPlan) =>
  planDistance(left, right, PROVISIONAL_THRESHOLDS);

const calendarOf = ({ calendar }: PlanDistance) =>
  calendar.result === "measured" ? calendar.value : calendar.missing;

const SAME_TRAINING = { "load-shape": 0, "session-content": 0, "intensity-mix": 0 };
const NO_WEEKS: ScorecardPlan = { title: "Nothing", weeks: [] };

const RANDOM_PLANS = sampleAthletes(20261228, 60).flatMap((input) => todaysPlanner(input) ?? []);
const RANDOM_PAIRS = RANDOM_PLANS.slice(1).map(
  (plan, index) => [RANDOM_PLANS[index], plan] as const,
);

const renamed = (plan: ScorecardPlan): ScorecardPlan => ({
  title: "Another title",
  weeks: plan.weeks.map((week) => ({
    ...week,
    claimedPhase: "another phase",
    claimedEasier: !week.claimedEasier,
    sessions: week.sessions.map((session) => ({
      ...session,
      id: `other-${session.id}`,
      name: "Another name",
      claimedPurpose: "another purpose",
    })),
  })),
});

describe("the distance between two plans", () => {
  it("is zero for a plan with other names and labels", () => {
    for (const plan of [SOUND_PLAN, ...RANDOM_PLANS]) {
      const distance = apart(plan, renamed(plan));
      expect(distance).toMatchObject(SAME_TRAINING);
      expect([0, "the day of each ride", "rides of the same kind"]).toContain(calendarOf(distance));
    }
  });

  it("is zero for the same plan on later dates", () => {
    expect(apart(SOUND_PLAN, startedLater(SOUND_PLAN, 28))).toEqual({
      ...SAME_TRAINING,
      calendar: { result: "measured", value: 0 },
    });
  });

  it("is the same in both directions, and always from 0 to 1", () => {
    for (const [left, right] of RANDOM_PAIRS) {
      const [there, back] = [apart(left, right), apart(right, left)];
      for (const part of TRAINING_PARTS) {
        expect(there[part]).toBeCloseTo(back[part], 10);
        expect(there[part]).toBeGreaterThanOrEqual(0);
        expect(there[part]).toBeLessThanOrEqual(1);
      }
      expect(there.calendar.result).toBe(back.calendar.result);
    }
  });

  it("is one in every part between a plan and nothing, and zero between two empty plans", () => {
    const everything = { "load-shape": 1, "session-content": 1, "intensity-mix": 1 };
    expect(apart(SOUND_PLAN, NO_WEEKS)).toMatchObject(everything);
    expect(apart(SOUND_PLAN, withoutRides(SOUND_PLAN))).toMatchObject(everything);
    expect(apart(NO_WEEKS, NO_WEEKS)).toMatchObject(SAME_TRAINING);
    expect(calendarOf(apart(SOUND_PLAN, NO_WEEKS))).toBe("rides of the same kind");
  });
});

const intervals = (percent: number, minutes = 10) =>
  keyRide(TUESDAY, "Intervals", sets(3, [effort(minutes, at(percent))], 5), {
    warmUp: 15,
    coolDown: 10,
  });

const hardWeeks = (weeksWithAnotherRide: number) =>
  writtenPlan(
    "Hard weeks",
    Array.from({ length: 4 }, (_, week) => ({
      rides: [
        week < weeksWithAnotherRide ? hardRide(THURSDAY) : easyRide(THURSDAY, 75),
        intervals(95),
        easyRide(SUNDAY, 120),
      ],
    })),
  );

const longerSundays = (minutes: number) =>
  [1, 2, 3].reduce(
    (plan, week) =>
      rideChanged(plan, week, SUNDAY, { minutes, steps: [{ minutes, target: at(65) }] }),
    SOUND_PLAN,
  );

const shorterBy = (weeks: number): ScorecardPlan => ({
  ...SOUND_PLAN,
  weeks: SOUND_PLAN.weeks.slice(0, SOUND_PLAN.weeks.length - weeks),
});

const effortsAt = (percent: number) =>
  writtenPlan("Efforts", [{ rides: [intervals(percent), easyRide(SUNDAY, 120)] }]);

const effortsOf = (minutes: number) =>
  writtenPlan("Efforts", [{ rides: [intervals(95, minutes), easyRide(SUNDAY, 120)] }]);

describe("a stronger version of the same change", () => {
  it.each<[string, TrainingPart, readonly ScorecardPlan[]]>([
    ["longer long rides", "load-shape", [120, 135, 150, 180].map(longerSundays)],
    ["longer long rides", "session-content", [120, 135, 150, 180].map(longerSundays)],
    ["more lost weeks", "load-shape", [0, 1, 2, 3].map(shorterBy)],
    ["more lost weeks", "session-content", [0, 1, 2, 3].map(shorterBy)],
    ["more easy rides made hard", "intensity-mix", [0, 1, 2, 3, 4].map(hardWeeks)],
    ["more easy rides made hard", "session-content", [0, 1, 2, 3, 4].map(hardWeeks)],
    ["longer efforts", "session-content", [10, 12, 15, 20].map(effortsOf)],
    ["harder efforts", "load-shape", [90, 95, 100, 105].map(effortsAt)],
  ])("%s is further away in %s", (_name, part, [start, ...stronger]) => {
    const distances = stronger.map((plan) => apart(start, plan)[part]);
    expect(distances[0]).toBeGreaterThan(0);
    distances
      .slice(1)
      .forEach((distance, index) => expect(distance).toBeGreaterThan(distances[index]));
  });
});

describe("the calendar part", () => {
  const moved = (weeks: number) =>
    SOUND_PLAN.weeks.slice(0, weeks).reduce(
      (plan, { number }) =>
        weekChanged(plan, number, ({ start, sessions }) => ({
          sessions: sessions.map((session) =>
            session.minutes === 120 ? { ...session, date: start } : session,
          ),
        })),
      SOUND_PLAN,
    );

  it("grows with each moved ride and changes no other part", () => {
    const distances = [0, 1, 2, 3].map((weeks) => apart(SOUND_PLAN, moved(weeks)));
    expect(distances.map(calendarOf)).toEqual([0, 1 / 15, 2 / 15, 3 / 15]);
    for (const distance of distances) expect(distance).toMatchObject(SAME_TRAINING);
  });

  it("is not measurable for a flexible week, while the training parts are", () => {
    const flexible = withoutDates(SOUND_PLAN);
    for (const pair of [apart(SOUND_PLAN, flexible), apart(flexible, flexible)]) {
      expect(calendarOf(pair)).toBe("the day of each ride");
      expect(pair).toMatchObject(SAME_TRAINING);
    }
    expect(apart(flexible, withoutDates(longerSundays(180)))).toMatchObject({
      "load-shape": apart(SOUND_PLAN, longerSundays(180))["load-shape"],
      "session-content": apart(SOUND_PLAN, longerSundays(180))["session-content"],
    });
  });
});

describe("the content part", () => {
  it("compares rides of the same kind with each other, in the closest order", () => {
    const week = (...minutes: number[]) =>
      writtenPlan("Easy week", [
        { rides: minutes.map((each, index) => easyRide(index === 0 ? 1 : 3, each)) },
      ]);
    expect(apart(week(60, 120), week(120, 60))["session-content"]).toBe(0);
    expect(apart(week(60, 120), week(120))["session-content"]).toBe(1 / 2);
  });

  it("uses an estimate for a ride without steps", () => {
    const event = (minutes: number) =>
      writtenPlan("Event", [{ rides: [eventRide(SATURDAY, "Event", minutes)] }]);
    expect(apart(event(60), event(60))).toMatchObject(SAME_TRAINING);
    expect(apart(event(60), event(120))["session-content"]).toBeCloseTo(1 / 2, 10);
  });
});
