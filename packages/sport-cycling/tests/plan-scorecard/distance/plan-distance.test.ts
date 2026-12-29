import { beforeAll, describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import {
  planDistance,
  TRAINING_PARTS,
  type PlanDistance,
  type TrainingPart,
} from "../../../src/plan-scorecard/distance/plan-distance.js";
import type { PlanStep, ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { sampleAthletes } from "../athletes/random-athletes.js";
import { HANG_LIMIT_MS } from "../hang-limit.js";
import {
  hardRide,
  rideChanged,
  SOUND_ATHLETE,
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

const FOR_A_FOCUS: AthleteCard = SOUND_ATHLETE;

const apart = (left: ScorecardPlan, right: ScorecardPlan, card = FOR_A_FOCUS) =>
  planDistance({ card, plan: left }, { card, plan: right }, PROVISIONAL_THRESHOLDS);

const calendarOf = ({ calendar }: PlanDistance) =>
  calendar.result === "measured" ? calendar.value : calendar.missing;

const SAME_TRAINING = {
  "load-shape": 0,
  "session-content": 0,
  "intensity-mix": 0,
  structure: 0,
};
const NO_WEEKS: ScorecardPlan = { title: "Nothing", weeks: [] };

let randomPlans: readonly ScorecardPlan[] = [];

beforeAll(() => {
  randomPlans = sampleAthletes(20261228, 60).flatMap((input) => todaysPlanner(input) ?? []);
}, HANG_LIMIT_MS);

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
    for (const plan of [SOUND_PLAN, ...randomPlans]) {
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
    for (const [index, right] of randomPlans.slice(1).entries()) {
      const left = randomPlans[index];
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
    const everything = {
      "load-shape": 1,
      "session-content": 1,
      "intensity-mix": 1,
      structure: 1,
    };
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

const ridesOf = (...rides: readonly (readonly PlanStep[])[]) =>
  writtenPlan("Written rides", [
    {
      rides: rides.map((steps, index) => ({
        ...easyRide(RIDE_DAYS[index], 0),
        minutes: steps.reduce((sum, { minutes }) => sum + minutes, 0),
        steps,
      })),
    },
  ]);
const RIDE_DAYS = [TUESDAY, THURSDAY] as const;

describe("a ride that has more than one partner of the same size", () => {
  const twoRides = ridesOf([effort(60, at(65))], [effort(60, at(65))]);
  const onlyOn = (weekday: (typeof RIDE_DAYS)[number]) =>
    writtenPlan("One ride", [{ rides: [easyRide(weekday, 60)] }]);

  it("is compared with the one on its own weekday", () => {
    for (const weekday of RIDE_DAYS) {
      expect(calendarOf(apart(onlyOn(weekday), twoRides))).toBe(0);
      expect(calendarOf(apart(twoRides, onlyOn(weekday)))).toBe(0);
    }
  });
});

describe("one ride without a day", () => {
  it("leaves the calendar not measurable, although the other rides have one", () => {
    const [week, ...others] = SOUND_PLAN.weeks;
    const [ride, ...rides] = week.sessions;
    const sessions = [{ ...ride, date: null }, ...rides];
    const plan = { ...SOUND_PLAN, weeks: [{ ...week, sessions }, ...others] };
    expect(calendarOf(apart(SOUND_PLAN, plan))).toBe("the day of each ride");
  });
});

describe("the structure part", () => {
  const week = (kind: string, percent = 95) => ({
    rides:
      kind === "L"
        ? [intervals(percent), easyRide(SUNDAY, 180)]
        : [easyRide(TUESDAY, 60), easyRide(SUNDAY, 60)],
  });
  const block = (kinds: string, percent = 95) =>
    writtenPlan(
      kinds,
      [...kinds].map((kind) => week(kind, percent)),
    );

  it("counts the weeks that are of another kind", () => {
    const start = block("LLLRLLLR");
    expect(["LLLRLLRL", "LLRLLLRL"].map((kinds) => apart(start, block(kinds)).structure)).toEqual([
      2 / 8,
      4 / 8,
    ]);
  });

  it("counts a missing week in full", () => {
    expect(apart(block("LLLR"), block("LLLRL")).structure).toBe(1 / 5);
  });

  it("tells phases with other hard work apart, although the week kinds are the same", () => {
    expect(apart(block("LLLR"), block("LLLR", 118)).structure).toBe(1);
    expect(apart(block("LLLR"), block("LLLR", 96)).structure).toBe(0);
  });

  it("knows a taper by the event", () => {
    const raceWeek = { rides: [easyRide(TUESDAY, 60), eventRide(SUNDAY, "Event", 60)] };
    const plan = writtenPlan("Taper", [..."LLLR"].map((kind) => week(kind)).concat(raceWeek));
    const forTheEvent: AthleteCard = {
      ...FOR_A_FOCUS,
      goal: { kind: "event", date: plan.weeks[4].end },
    };
    expect(apart(plan, plan, forTheEvent).structure).toBe(0);
    expect(
      planDistance(
        { card: forTheEvent, plan },
        { card: FOR_A_FOCUS, plan: block("LLLRR") },
        PROVISIONAL_THRESHOLDS,
      ).structure,
    ).toBe(2 / 5);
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
    expect(apart(week(60, 120), week(60))["session-content"]).toBe(1 / 2);
  });

  it("does not compare a hard ride with one of another type", () => {
    expect(apart(effortsAt(95), effortsAt(118))["session-content"]).toBe(2 / 3);
    expect(apart(effortsAt(95), effortsAt(100))["session-content"]).toBeLessThan(1 / 4);
  });

  it("does not take the top of endurance riding for an effort", () => {
    const [below, top] = [74, 75].map((percent) => ridesOf([effort(60, at(percent))]));
    expect(apart(below, top)["session-content"]).toBeLessThan(1 / 20);
  });

  it("uses an estimate for a ride without steps", () => {
    const event = (minutes: number) =>
      writtenPlan("Event", [{ rides: [eventRide(SATURDAY, "Event", minutes)] }]);
    expect(apart(event(60), event(60))).toMatchObject(SAME_TRAINING);
    expect(apart(event(60), event(120))["session-content"]).toBeCloseTo(1 / 2, 10);
    const besideAnEasyRide = (minutes: number) =>
      writtenPlan("Event", [
        { rides: [easyRide(TUESDAY, 60), eventRide(SATURDAY, "Event", minutes)] },
      ]);
    const mix = apart(besideAnEasyRide(60), besideAnEasyRide(120))["intensity-mix"];
    expect(mix).toBeCloseTo(2 / 3 - 1 / 2, 10);
  });
});

describe("each term of a part counts on its own", () => {
  it("the load, when the minutes and the zones are the same", () => {
    const [light, firm] = [58, 74].map((percent) => ridesOf([effort(60, at(percent))]));
    expect(apart(light, firm)["session-content"]).toBeCloseTo(1 - (58 / 74) ** 2, 10);
  });

  it("the zones, when the load is the same", () => {
    const [short, long] = [ridesOf([effort(60, at(60))]), ridesOf([effort(86.4, at(50))])];
    expect(apart(short, long)["load-shape"]).toBeCloseTo(0, 10);
    expect(apart(short, long)["session-content"]).toBe(1);
  });

  it("the kinds of ride, when the time in each zone is the same", () => {
    const easy = effort(55, at(65));
    const oneHard = ridesOf([effort(50, at(65)), effort(10, at(90))], [effort(5, at(65)), easy]);
    const noneHard = ridesOf([easy, effort(5, at(90))], [easy, effort(5, at(90))]);
    expect(apart(oneHard, noneHard)["intensity-mix"]).toBe(0.5);
  });

  it("the time in each zone, when the kinds of ride are the same", () => {
    const [spin, ride] = [50, 65].map((percent) => ridesOf([effort(60, at(percent))]));
    expect(apart(spin, ride)["intensity-mix"]).toBe(1);
  });
});

describe("the order of the rides inside a week", () => {
  const oneLong = [effort(38, at(91)), effort(10, at(50))];
  const twoShort = [effort(19, at(91)), effort(10, at(50)), effort(19, at(91))];
  const [there, back] = [ridesOf(oneLong, twoShort), ridesOf(twoShort, oneLong)];

  it("changes no training part when two rides have the same load", () => {
    expect(apart(there, back)).toMatchObject(SAME_TRAINING);
    expect(apart(withoutDates(there), withoutDates(back))).toMatchObject(SAME_TRAINING);
  });

  it("still shows in the calendar part, and another ride still shows in the content", () => {
    expect(calendarOf(apart(there, back))).toBe(1);
    expect(apart(there, ridesOf(oneLong, oneLong))["session-content"]).toBeGreaterThan(0);
  });
});
