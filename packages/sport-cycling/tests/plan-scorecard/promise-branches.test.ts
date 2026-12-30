import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../src/plan-scorecard/athlete.js";
import { dateAfter } from "../../src/plan-scorecard/civil-date.js";
import type { PlanSession, ScorecardPlan, Weekday } from "../../src/plan-scorecard/plan.js";
import { outcomeOf, textsOf, weeksIn } from "./check-outcome.js";
import {
  hardRide,
  rideAdded,
  rideChanged,
  SOUND_PLAN,
  startedLater,
  weekChanged,
  withoutDates,
  withoutRides,
} from "./plans/sound-plan.js";
import {
  easyRide,
  eventRide,
  PLAN_START,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  writtenPlan,
} from "./plans/written-plan.js";

const FLEXIBLE = { rideDays: { kind: "flexible" } } as const satisfies Partial<AthleteCard>;
const EVENT_DATE = "1999-01-31";
const EVENT_GOAL = { goal: { kind: "event", date: EVENT_DATE } } as const;
const onDate = (date: string) => ({ goal: { kind: "event", date } }) as const;
const hardSteps = hardRide(TUESDAY).steps;
const event: Partial<PlanSession> = { role: "event", minutes: 90, steps: null };
const EVENT_PLAN = rideChanged(SOUND_PLAN, 4, SUNDAY, event);
const NO_WEEKS: ScorecardPlan = { title: "Nothing", weeks: [] };

const planOfWeeks = (count: number) =>
  writtenPlan(
    "Weeks",
    Array.from({ length: count }, () => ({ rides: [easyRide(TUESDAY, 60)] })),
  );

describe("the order and the dates of the weeks", () => {
  it("fails a week that does not last seven days", () => {
    const plan = weekChanged(SOUND_PLAN, 2, ({ end }) => ({ end: dateAfter(end, -1) }));
    expect(textsOf(outcomeOf("weeks-in-order", plan))).toEqual([
      expect.stringContaining("Week 2: the week does not last seven days; measured 6 days"),
    ]);
  });

  it("fails a gap between two weeks", () => {
    const plan = weekChanged(SOUND_PLAN, 3, ({ start, end }) => ({
      start: dateAfter(start, 1),
      end: dateAfter(end, 1),
    }));
    expect(textsOf(outcomeOf("weeks-in-order", plan))).toEqual([
      expect.stringContaining(
        "Week 3: the week does not start where the week before it ended; measured 15 days, expected exactly 14 days",
      ),
    ]);
  });

  it("fails a ride dated before its week", () => {
    const plan = rideChanged(SOUND_PLAN, 2, SUNDAY, { date: "1999-01-10" });
    expect(textsOf(outcomeOf("dates-inside-week", plan))[0]).toContain("measured -1 days");
  });
});

describe("the length of the plan", () => {
  const goalIn = (weeks: number, day = 0) =>
    ({
      goal: { kind: "event", date: dateAfter(PLAN_START, (weeks - 1) * 7 + day) },
    }) as const;
  const length = (weeks: number, athlete: Partial<AthleteCard>) =>
    outcomeOf("length-as-asked", planOfWeeks(weeks), athlete).result;

  it("ends in the week of the event, on its first and on its last day", () => {
    for (const day of [0, 6])
      expect([5, 6, 7].map((weeks) => length(weeks, goalIn(6, day)))).toEqual([
        "fail",
        "pass",
        "fail",
      ]);
  });

  it("is a base plan of 12 weeks when the event is more than 24 weeks away", () => {
    expect([12, 24].map((weeks) => length(weeks, goalIn(24)))).toEqual(["fail", "pass"]);
    expect([11, 12, 13, 25].map((weeks) => length(weeks, goalIn(25)))).toEqual([
      "fail",
      "pass",
      "fail",
      "fail",
    ]);
  });

  it("is never nothing", () => {
    const texts = [{}, EVENT_GOAL].map((athlete) =>
      textsOf(outcomeOf("length-as-asked", NO_WEEKS, athlete)),
    );
    expect(texts).toEqual([
      [expect.stringContaining("The whole plan: the plan does not have the length it should")],
      [expect.stringContaining("measured 0 weeks, expected at least 1 week")],
    ]);
  });
});

describe("a plan without rides", () => {
  it("breaks the promise that a plan holds a ride", () => {
    for (const plan of [NO_WEEKS, withoutRides(SOUND_PLAN)])
      expect(weeksIn(outcomeOf("holds-a-ride", plan))).toEqual([null]);
  });

  it("may still hold one empty week", () => {
    const plan = weekChanged(SOUND_PLAN, 2, () => ({ sessions: [] }));
    expect(outcomeOf("holds-a-ride", plan).result).toBe("pass");
  });
});

describe("a plan with nothing that a promise is about", () => {
  it.each([
    "usable-days",
    "longest-ride",
    "hard-sessions-per-week",
    "rides-per-week",
    "nothing-after-event",
  ])("does not keep %s without rides", (id) => {
    const empty = writtenPlan("Empty", [{ rides: [] }]);
    expect(outcomeOf(id, empty, onDate("1999-01-10")).result).toBe("not-applicable");
  });

  it.each(["weekly-hours", "weeks-in-order"])("does not keep %s without weeks", (id) => {
    expect(outcomeOf(id, NO_WEEKS).result).toBe("not-applicable");
  });

  it("does not keep the rides of a calendar week without rides", () => {
    const empty = startedLater(writtenPlan("Empty", [{ rides: [] }]), 1);
    expect(outcomeOf("rides-per-calendar-week", empty).result).toBe("not-applicable");
  });

  it.each(["usable-days", "nothing-after-event"])("does not keep %s with only the event", (id) => {
    const onlyTheEvent = writtenPlan("Event", [{ rides: [eventRide(SUNDAY, "Event", 90)] }]);
    expect(outcomeOf(id, onlyTheEvent, onDate("1999-01-10")).result).toBe("not-applicable");
  });

  it("does not keep the minutes of a day when the limited week has no rides", () => {
    const ownRide = withoutDates(
      writtenPlan("Own ride", [
        { rides: [{ ...easyRide(SUNDAY, 120, "Group ride"), role: "group-ride" }] },
        { rides: [] },
      ]),
    );
    const rules: AthleteRule[] = [
      { kind: "group-ride", weekday: SUNDAY, minutes: 120, effort: "easy" },
      { kind: "dates-minutes", from: "1999-01-12", to: "1999-01-12", minutes: 60 },
    ];
    expect(outcomeOf("day-minutes", ownRide, { rules }).result).toBe("not-applicable");
  });
});

describe("the start of the plan", () => {
  const start = (days: number, athlete: Partial<AthleteCard>) =>
    outcomeOf("start-as-chosen", startedLater(SOUND_PLAN, days), athlete);
  const today = PLAN_START;
  const chosen = (chosenStart: string, rest: Partial<AthleteCard> = {}) => ({
    today,
    chosenStart,
    ...rest,
  });

  it("is never before today", () => {
    expect(textsOf(start(-1, { today }))).toEqual([
      "The whole plan: the plan starts on 1999-01-03, counted in days after today; measured -1 days, expected at least 0 days (the app's promise in packages/sport-cycling/tests/creation-draft-rules.test.ts).",
    ]);
  });

  it("is not measurable without today or a wanted start, and nothing without weeks", () => {
    expect(start(0, {})).toEqual({ result: "not-measurable", missing: "today's date" });
    expect(start(0, { today })).toEqual({
      result: "not-measurable",
      missing: "the first day of the athlete's week",
    });
    expect(outcomeOf("start-as-chosen", NO_WEEKS, { today }).result).toBe("not-applicable");
  });

  it("is the next first day of the athlete's week when they chose none", () => {
    const usual = (weekStartsOn: Weekday, rest: Partial<AthleteCard> = {}) =>
      [0, 5, 7].map((days) => start(days, { today, weekStartsOn, ...rest }).result);
    expect(usual(1)).toEqual(["pass", "fail", "fail"]);
    expect(usual(SATURDAY)).toEqual(["fail", "pass", "fail"]);
    expect(textsOf(start(7, { today, weekStartsOn: 1 }))).toEqual([
      "The whole plan: the plan starts on 1999-01-11, counted in days after 1999-01-04; measured 7 days, expected exactly 0 days (the app's promise in packages/sport-cycling/tests/creation-draft-rules.test.ts).",
    ]);
    const goal = { kind: "event", date: "1999-01-08" } as const;
    expect(usual(SATURDAY, { goal })).toEqual(["pass", "fail", "fail"]);
    const rules: AthleteRule[] = [{ kind: "dates-blocked", from: today, to: "1999-01-10" }];
    expect(usual(1, { rules })).toEqual(["fail", "fail", "pass"]);
  });

  it("follows the athlete's choice, not the first day of their week", () => {
    const choice = chosen("1999-01-09", { weekStartsOn: 1 });
    expect([0, 5].map((days) => start(days, choice).result)).toEqual(["fail", "pass"]);
  });

  it("is the event's own day when a passed choice moves exactly there", () => {
    const goal = { kind: "event", date: "1999-01-08" } as const;
    const moved = chosen("1999-01-01", { goal });
    expect([4, 0].map((days) => start(days, moved).result)).toEqual(["pass", "fail"]);
  });

  it("moves a passed choice by whole weeks, or to today when the event would come first", () => {
    const passed = chosen("1999-01-01");
    expect([4, 3, 0].map((days) => start(days, passed).result)).toEqual(["pass", "fail", "fail"]);
    const goal = { kind: "event", date: "1999-01-06" } as const;
    expect([4, 0].map((days) => start(days, { ...passed, goal }).result)).toEqual(["fail", "pass"]);
  });

  it("stays the chosen day when the event comes before it", () => {
    const goal = { kind: "event", date: "1999-01-06" } as const;
    const late = chosen("1999-01-09", { goal });
    expect([0, 5].map((days) => start(days, late).result)).toEqual(["fail", "pass"]);
  });

  it("is not promised when the athlete never has a day to ride", () => {
    const rules: AthleteRule[] = [{ kind: "dates-blocked", from: null, to: null }];
    expect(start(7, chosen(today, { rules })).result).toBe("pass");
  });

  it("moves by whole weeks past weeks with no day to ride", () => {
    const timeOff = (to: string): AthleteRule[] => [{ kind: "dates-blocked", from: today, to }];
    const results = (rules: AthleteRule[], rest: Partial<AthleteCard> = {}) =>
      [0, 7, 14].map((days) => start(days, chosen(today, { rules, ...rest })).result);
    expect(results(timeOff("1999-01-17"))).toEqual(["fail", "fail", "pass"]);
    expect(results(timeOff("1999-01-09"))).toEqual(["pass", "fail", "fail"]);
    const saturdays = { rideDays: { kind: "chosen", weekdays: [SATURDAY] } } as const;
    expect(results(timeOff("1999-01-09"), saturdays)).toEqual(["fail", "pass", "fail"]);
    expect(results(timeOff("1999-01-09"), FLEXIBLE)).toEqual(["pass", "fail", "fail"]);
  });
});

describe("limits that hold for every kind of ride", () => {
  const group: Partial<PlanSession> = { role: "group-ride", steps: null, statedEffort: "easy" };

  it("adds up two rides on one day", () => {
    const plan = rideAdded(SOUND_PLAN, 2, THURSDAY);
    const limit = (minutes: number) =>
      outcomeOf("day-minutes", plan, {
        rules: [{ kind: "weekday-minutes", weekday: THURSDAY, minutes }],
      }).result;
    expect([89, 90].map(limit)).toEqual(["fail", "pass"]);
  });

  it.each([
    [30, 120],
    [120, 30],
  ])("follows the strictest of two limits on one day, given as %i and %i minutes", (...limits) => {
    const rules = limits.map((minutes): AthleteRule => ({
      kind: "weekday-minutes",
      weekday: THURSDAY,
      minutes,
    }));
    const outcome = outcomeOf("day-minutes", SOUND_PLAN, { rules });
    expect(textsOf(outcome)[0]).toContain("measured 60 minutes, expected at most 30 minutes");
  });

  it("does not let the athlete's own group ride share its day with another ride", () => {
    const plan = rideAdded(SOUND_PLAN, 1, SATURDAY, group);
    const rules: AthleteRule[] = [
      { kind: "group-ride", weekday: SATURDAY, minutes: 30, effort: "easy" },
    ];
    expect(textsOf(outcomeOf("one-ride-a-day", plan, { rules }))).toEqual([
      expect.stringContaining("the day already holds a ride; measured 2 sessions"),
    ]);
  });

  it("does not take a ride of 0 minutes for a ride", () => {
    const steps = [{ minutes: 0, target: { kind: "steady", percent: 60 } }] as const;
    const plan = rideChanged(SOUND_PLAN, 1, THURSDAY, { minutes: 0, steps });
    expect(textsOf(outcomeOf("minutes-match-steps", plan))).toEqual([
      expect.stringContaining("the steps do not add up to the ride's minutes"),
    ]);
  });

  it("keeps the event and a group ride under the longest ride", () => {
    const over = (change: Partial<PlanSession>) =>
      outcomeOf("longest-ride", rideChanged(SOUND_PLAN, 2, SUNDAY, { ...change, minutes: 181 }));
    expect([group, event].map((ride) => over(ride).result)).toEqual(["fail", "fail"]);
  });

  it("keeps a group ride off a blocked day", () => {
    const plan = rideChanged(SOUND_PLAN, 2, SATURDAY, group);
    const rules = [{ kind: "weekday-blocked", weekday: SATURDAY }] as const;
    expect(weeksIn(outcomeOf("blocked-days", plan, { rules }))).toEqual([1, 2, 3]);
  });

  it("has nothing to say about blocked days in weeks without a ride", () => {
    const plan = weekChanged(SOUND_PLAN, 2, () => ({ sessions: [] }));
    const rules = [{ kind: "dates-blocked", from: "1999-01-11", to: "1999-01-17" }] as const;
    expect(outcomeOf("blocked-days", plan, { rules }).result).toBe("not-applicable");
  });

  it("does not let the steps be a minute off", () => {
    const plan = rideChanged(SOUND_PLAN, 2, THURSDAY, { minutes: 61 });
    expect(weeksIn(outcomeOf("minutes-match-steps", plan))).toEqual([2]);
  });

  it("does not let a week be a minute over the weekly hours", () => {
    const limit = (weeklyMinutesLimit: number) =>
      outcomeOf("weekly-hours", SOUND_PLAN, { weeklyMinutesLimit }).result;
    expect([309, 310].map(limit)).toEqual(["fail", "pass"]);
  });

  it("finds two hard sessions on one day", () => {
    const plan = rideAdded(SOUND_PLAN, 2, TUESDAY, { steps: hardSteps });
    expect(textsOf(outcomeOf("hard-day-spacing", plan))[0]).toContain("measured 0 days");
  });

  it("keeps the first and the last day of a window", () => {
    const rules = (kind: "dates-blocked" | "dates-without-hard") =>
      [{ kind, from: "1999-01-12", to: "1999-01-14" }] as const;
    const added = rideAdded(SOUND_PLAN, 2, WEDNESDAY);
    const blocked = outcomeOf("blocked-days", added, { rules: rules("dates-blocked") });
    expect(weeksIn(blocked)).toEqual([2, 2, 2]);
    const hard = rideChanged(SOUND_PLAN, 2, THURSDAY, { steps: hardSteps });
    const outcome = outcomeOf("days-without-hard", hard, { rules: rules("dates-without-hard") });
    expect(weeksIn(outcome)).toEqual([2, 2]);
  });
});

describe("the rides around the event", () => {
  it("fails a ride on the day after the event and a second event later", () => {
    const early = { goal: { kind: "event", date: "1999-01-30" } } as const;
    const plan = rideAdded(SOUND_PLAN, 4, SATURDAY, event);
    expect(textsOf(outcomeOf("nothing-after-event", plan, early))).toEqual([
      expect.stringContaining("Easy ride on 1999-01-31"),
    ]);
    const second = rideChanged(plan, 4, SUNDAY, event);
    expect(textsOf(outcomeOf("nothing-after-event", second, early))).toEqual([
      expect.stringContaining("measured -1 days, expected at least 1 day"),
    ]);
  });

  it("finds the ride on the day of the event also when the only other ride has no day", () => {
    const eventWeek = rideAdded(writtenPlan("One week", [{ rides: [] }]), 1, SUNDAY, event);
    const athlete = { goal: { kind: "event", date: "1999-01-10" } } as const;
    const undated = rideAdded(eventWeek, 1, TUESDAY, { date: null });
    expect(outcomeOf("nothing-after-event", undated, athlete).result).toBe("not-measurable");
    const both = rideAdded(undated, 1, SUNDAY);
    expect(weeksIn(outcomeOf("nothing-after-event", both, athlete))).toEqual([1]);
  });

  it("cannot place a ride without a day in the week of the event, but can before it", () => {
    const undated = (week: number) => rideChanged(EVENT_PLAN, week, TUESDAY, { date: null });
    expect(outcomeOf("nothing-after-event", undated(4), EVENT_GOAL)).toEqual({
      result: "not-measurable",
      missing: "the day of each ride",
    });
    expect(outcomeOf("nothing-after-event", undated(3), EVENT_GOAL).result).toBe("pass");
  });
});

describe("the open days of a flexible week", () => {
  const week = (rides: number, dated: readonly Partial<PlanSession>[] = []) => {
    const plan = withoutDates(
      writtenPlan("Flexible", [
        { rides: ([1, 2, 3, 4, 5, 6] as const).slice(0, rides).map((day) => easyRide(day, 30)) },
      ]),
    );
    return dated.reduce<ScorecardPlan>((all, ride) => rideAdded(all, 1, TUESDAY, ride), plan);
  };
  const fits = (plan: ScorecardPlan, athlete: Partial<AthleteCard> = {}) =>
    outcomeOf("flexible-rides-fit", plan, { ...FLEXIBLE, ...athlete }).result;
  const without = (...rules: AthleteRule[]) => ({ rules });

  it("leaves out a day that already holds a ride", () => {
    const taken = [{}, { date: "1999-01-06" }];
    expect([5, 6].map((rides) => fits(week(rides, taken)))).toEqual(["pass", "fail"]);
  });

  it("leaves out blocked days and days of 0 minutes", () => {
    const rules = without(
      { kind: "weekday-blocked", weekday: 1 },
      { kind: "weekday-minutes", weekday: 2, minutes: 0 },
    );
    expect([5, 6].map((rides) => fits(week(rides), rules))).toEqual(["pass", "fail"]);
  });

  it("leaves out the day of the event and the days after it", () => {
    const goal = { kind: "event", date: "1999-01-08" } as const;
    expect([4, 5].map((rides) => fits(week(rides), { goal }))).toEqual(["pass", "fail"]);
  });

  it("depends on the day of an undated group ride and on an unknown effort", () => {
    const group = { role: "group-ride", steps: null, date: null } as const;
    expect(fits(week(2, [{ ...group, statedEffort: "easy" }]))).toBe("not-measurable");
    expect(fits(week(2, [{ steps: null, date: null }]))).toBe("not-measurable");
    expect(fits(SOUND_PLAN)).toBe("not-applicable");
  });
});

describe("a ride whose day or effort is missing", () => {
  const rules = [{ kind: "weekday-without-hard", weekday: SATURDAY }] as const;
  const unknown = { role: "group-ride", steps: null, statedEffort: null } as const;

  it("is not measurable on a day without hard riding", () => {
    const plan = rideChanged(SOUND_PLAN, 2, SATURDAY, unknown);
    expect(outcomeOf("days-without-hard", plan, { rules })).toEqual({
      result: "not-measurable",
      missing: "the effort of a ride that has no steps",
    });
    const elsewhere = rideChanged(SOUND_PLAN, 2, SUNDAY, unknown);
    expect(outcomeOf("days-without-hard", elsewhere, { rules }).result).toBe("pass");
  });

  it("is not measurable against the athlete's ride days", () => {
    expect(outcomeOf("usable-days", rideChanged(SOUND_PLAN, 2, SATURDAY, { date: null }))).toEqual({
      result: "not-measurable",
      missing: "the day of each ride",
    });
  });

  it("compares an undated group ride with the limits of the whole week", () => {
    const group = { role: "group-ride", steps: null, statedEffort: "easy", date: null } as const;
    const plan = rideChanged(SOUND_PLAN, 2, SUNDAY, group);
    const limits = (loosest: number, strictest: number): AthleteRule[] =>
      ([1, 2, 3, 4, 5, 6, 7] as const).map((weekday) => ({
        kind: "weekday-minutes",
        weekday,
        minutes: weekday === 1 ? strictest : loosest,
      }));
    const result = (loosest: number, strictest: number) =>
      outcomeOf("day-minutes", plan, { rules: limits(loosest, strictest) }).result;
    expect(result(120, 120)).toBe("pass");
    expect(result(120, 119)).toBe("not-measurable");
    const short = rideChanged(withoutRides(SOUND_PLAN), 2, SUNDAY, {});
    const onlyGroup = rideAdded(short, 2, SUNDAY, { ...group, minutes: 60 });
    expect(weeksIn(outcomeOf("day-minutes", onlyGroup, { rules: limits(59, 30) }))).toEqual([2]);
  });
});
