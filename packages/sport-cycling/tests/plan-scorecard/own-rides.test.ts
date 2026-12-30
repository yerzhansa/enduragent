import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../src/plan-scorecard/athlete.js";
import type { Effort, PlanSession, ScorecardPlan, Weekday } from "../../src/plan-scorecard/plan.js";
import { outcomeOf, textsOf, weeksIn } from "./check-outcome.js";
import { hardRide, rideAdded, rideChanged, SOUND_PLAN } from "./plans/sound-plan.js";
import {
  easyRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  writtenPlan,
} from "./plans/written-plan.js";

const FRIDAY = 5;
const EVENT_DATE = "1999-01-31";
const EVENT_GOAL = { goal: { kind: "event", date: EVENT_DATE } } as const;
const DAY = "the day of each group ride and event";
const EFFORT = "the effort of a ride that has no steps";

const asked = (weekday: Weekday, minutes: number, effort: Effort): AthleteRule => ({
  kind: "group-ride",
  weekday,
  minutes,
  effort,
});

const group = (minutes: number, change: Partial<PlanSession> = {}): Partial<PlanSession> => ({
  name: "Group ride",
  role: "group-ride",
  minutes,
  steps: null,
  statedEffort: "easy",
  ...change,
});

const event = (change: Partial<PlanSession> = {}): Partial<PlanSession> => ({
  name: "Synthetic Gran Fondo",
  role: "event",
  minutes: 90,
  steps: null,
  ...change,
});

const saturdays = (ride: Partial<PlanSession>): ScorecardPlan =>
  [1, 2, 3].reduce(
    (plan, week) => rideChanged(plan, week, SATURDAY, ride),
    rideAdded(SOUND_PLAN, 4, SATURDAY, ride),
  );

const oneWeek = (...rides: Parameters<typeof writtenPlan>[1][number]["rides"][number][]) =>
  writtenPlan("One week", [{ rides }]);

const kept = (plan: ScorecardPlan, athlete: Partial<AthleteCard>) =>
  outcomeOf("group-rides-kept", plan, athlete);

const missing = (what: string) => ({ result: "not-measurable", missing: what });

describe("a ride the plan calls a group ride", () => {
  const named = { rules: [asked(SATURDAY, 60, "easy")] };

  it("breaks the promise on a weekday the athlete did not name", () => {
    const plan = rideChanged(saturdays(group(60)), 2, THURSDAY, group(60));
    expect(textsOf(kept(plan, named))).toEqual([
      'Week 2, Group ride on 1999-01-14: the plan calls the ride a group ride, but the athlete named none for this day; measured 1 session, expected at most 0 sessions (the athlete\'s answer "easy group ride of 60 minutes on Saturday").',
    ]);
  });

  it("breaks the promise for an athlete who named no group ride", () => {
    const outcome = kept(rideChanged(SOUND_PLAN, 2, THURSDAY, group(60)), {});
    expect(textsOf(outcome)[0]).toContain('(the athlete\'s answer "no group ride")');
  });

  it("must be on its day once", () => {
    const twice = rideAdded(saturdays(group(60)), 2, SATURDAY, group(60));
    expect(textsOf(kept(twice, named))).toEqual([
      expect.stringContaining("is not on 1999-01-16 exactly once; measured 2 sessions"),
    ]);
  });

  it("is not needed on a blocked day, on a day of 0 minutes or from the event on", () => {
    const without = SOUND_PLAN;
    const rules = (rule: AthleteRule) => ({ rules: [...named.rules, rule] });
    for (const rule of [
      { kind: "weekday-blocked", weekday: SATURDAY },
      { kind: "weekday-minutes", weekday: SATURDAY, minutes: 0 },
    ] as const)
      expect(kept(without, rules(rule)).result).toBe("not-applicable");
    const eventWeek = oneWeek(easyRide(TUESDAY, 60));
    const goal = { kind: "event", date: "1999-01-09" } as const;
    expect(kept(eventWeek, { ...named, goal }).result).toBe("not-applicable");
  });

  it("must be exactly as long as the athlete confirmed, unless a limit makes it shorter", () => {
    const outcomes = [59, 60, 61].map((minutes) => kept(saturdays(group(minutes)), named).result);
    expect(outcomes).toEqual(["fail", "pass", "fail"]);
    const limited = { ...named, longestRideMinutes: 45 };
    expect([44, 45].map((minutes) => kept(saturdays(group(minutes)), limited).result)).toEqual([
      "fail",
      "pass",
    ]);
  });

  it("may be shorter or missing only when group rides already fill the week", () => {
    const twoRides = { rules: [asked(SATURDAY, 60, "easy"), asked(SUNDAY, 60, "easy")] };
    const week = (first: number, second: number | null) => {
      const start = oneWeek(easyRide(SATURDAY, first), easyRide(SUNDAY, second ?? 1));
      const [planned] = start.weeks;
      const sessions = planned.sessions
        .slice(0, second === null ? 1 : 2)
        .map((ride) => ({ ...ride, ...group(ride.minutes) }));
      return { ...start, weeks: [{ ...planned, sessions }] };
    };
    const outcome = (plan: ScorecardPlan, weeklyMinutesLimit: number) =>
      kept(plan, { ...twoRides, weeklyMinutesLimit }).result;
    expect(outcome(week(60, 40), 100)).toBe("pass");
    expect(outcome(week(60, 40), 101)).toBe("fail");
    expect(outcome(week(60, null), 60)).toBe("pass");
    expect(outcome(week(60, null), 61)).toBe("fail");
    expect(outcome(week(61, 39), 100)).toBe("fail");
  });

  it("is still missing when a group ride the athlete did not name fills the week", () => {
    const plan = oneWeek({ ...easyRide(THURSDAY, 100), role: "group-ride" });
    expect(textsOf(kept(plan, { ...named, weeklyMinutesLimit: 100 }))).toEqual([
      expect.stringContaining("Week 1: the athlete's group ride is not on 1999-01-09"),
      expect.stringContaining("the athlete named none for this day"),
    ]);
  });

  it("must be easy on a day the athlete keeps free of hard riding", () => {
    const rules = [
      asked(SATURDAY, 60, "hard"),
      { kind: "weekday-without-hard", weekday: SATURDAY },
    ] as const;
    const outcomes = (["easy", "hard"] as const).map(
      (statedEffort) => kept(saturdays(group(60, { statedEffort })), { rules }).result,
    );
    expect(outcomes).toEqual(["pass", "fail"]);
  });

  it("is as hard as its steps, whatever its label says", () => {
    const { steps, minutes } = hardRide(SATURDAY);
    const labelledEasy = saturdays(group(minutes, { steps }));
    const effort = (wanted: Effort) =>
      textsOf(kept(labelledEasy, { rules: [asked(SATURDAY, minutes, wanted)] }));
    expect(effort("hard")).toEqual(["pass"]);
    expect(effort("easy")).toHaveLength(4);
    expect(effort("easy")[0]).toContain("does not have the effort the athlete confirmed");
  });
});

describe("two answers about a group ride on one weekday", () => {
  const rules = [asked(SATURDAY, 60, "easy"), asked(SATURDAY, 120, "hard")];
  const ride = (minutes: number, statedEffort: Effort | null) =>
    kept(saturdays(group(minutes, { statedEffort })), { rules });

  it("need one ride that keeps the minutes and the effort of the same answer", () => {
    expect(ride(60, "easy").result).toBe("pass");
    expect(ride(120, "hard").result).toBe("pass");
    expect(ride(120, "easy").result).toBe("fail");
    expect(ride(60, "hard").result).toBe("fail");
    expect(ride(60, null)).toEqual(missing(EFFORT));
  });
});

describe("a group ride that leaves something out", () => {
  const named = { rules: [asked(SATURDAY, 60, "easy")] };
  const without = (change: Partial<PlanSession>) =>
    rideChanged(saturdays(group(60)), 2, SATURDAY, change);

  it("is not measurable without its effort", () => {
    expect(kept(without({ statedEffort: null }), named)).toEqual(missing(EFFORT));
  });

  it("is not measurable without its day, whatever its minutes", () => {
    expect(kept(without({ date: null }), named)).toEqual(missing(DAY));
    expect(kept(without({ date: null }), { ...named, weeklyMinutesLimit: 60 })).toEqual(
      missing(DAY),
    );
  });

  it("is not measurable without its day when the athlete blocked the day it belongs to", () => {
    const plan = rideAdded(SOUND_PLAN, 1, SATURDAY, group(60, { date: null }));
    const rules: AthleteRule[] = [
      asked(SATURDAY, 60, "easy"),
      { kind: "weekday-blocked", weekday: SATURDAY },
    ];
    expect(kept(plan, { rules })).toEqual(missing(DAY));
  });

  it("still fails when the week needs more group rides than it holds", () => {
    const rules = [...named.rules, asked(SUNDAY, 120, "easy")];
    expect(weeksIn(kept(without({ date: null }), { rules }))).toEqual([1, 2, 3, 4]);
  });

  it("still fails when the week holds more group rides than the athlete named", () => {
    const plan = rideAdded(saturdays(group(60)), 2, FRIDAY, group(60, { date: null }));
    expect(textsOf(kept(plan, named))).toEqual([
      expect.stringContaining("Week 2, Group ride on any day: the plan calls the ride a group"),
    ]);
  });
});

describe("a ride the plan calls the event", () => {
  const onTheDay = (plan: ScorecardPlan, athlete: Partial<AthleteCard>) =>
    outcomeOf("event-on-its-day", plan, athlete);
  const planned = rideChanged(SOUND_PLAN, 4, SUNDAY, event());

  it("breaks the promise for an athlete without an event", () => {
    expect(textsOf(onTheDay(planned, {}))).toEqual([
      `Week 4, Synthetic Gran Fondo on ${EVENT_DATE}: the plan holds an event the athlete did not name; measured 1 session, expected at most 0 sessions (the athlete's answer "a plan without an event").`,
    ]);
  });

  it("breaks the promise on another day, next to the real one and twice on its day", () => {
    const another = rideChanged(planned, 2, SUNDAY, event());
    expect(weeksIn(onTheDay(another, EVENT_GOAL))).toEqual([2]);
    const moved = rideChanged(SOUND_PLAN, 3, SUNDAY, event());
    expect(weeksIn(onTheDay(moved, EVENT_GOAL))).toEqual([3, 4]);
    const dayBefore = rideChanged(SOUND_PLAN, 4, THURSDAY, event());
    expect(weeksIn(onTheDay(dayBefore, EVENT_GOAL))).toEqual([4, 4]);
    const twice = rideAdded(planned, 4, SUNDAY, event());
    expect(textsOf(onTheDay(twice, EVENT_GOAL))).toEqual([
      expect.stringContaining(`is not on ${EVENT_DATE} exactly once; measured 2 sessions`),
    ]);
  });

  it("is not measurable without its day in the week of the event, and wrong in another week", () => {
    const undated = (week: number) => rideChanged(SOUND_PLAN, week, SUNDAY, event({ date: null }));
    expect(onTheDay(undated(4), EVENT_GOAL)).toEqual(missing("the day of the event"));
    expect(weeksIn(onTheDay(undated(3), EVENT_GOAL))).toEqual([3, 4]);
  });

  it("may be left out only when the athlete blocked its day", () => {
    const blocked = { kind: "dates-blocked", from: EVENT_DATE, to: EVENT_DATE } as const;
    const zero = { kind: "weekday-minutes", weekday: SUNDAY, minutes: 0 } as const;
    for (const rule of [blocked, zero])
      expect(onTheDay(SOUND_PLAN, { ...EVENT_GOAL, rules: [rule] }).result).toBe("not-applicable");
    expect(onTheDay(SOUND_PLAN, EVENT_GOAL).result).toBe("fail");
  });
});

describe("the allowance for the athlete's own rides", () => {
  const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
  const rules = WEEKDAYS.map((weekday) => asked(weekday, 40, "easy"));
  const week = (rides: number, change: Partial<PlanSession> = {}, starts = 0) => {
    const plan = writtenPlan("Many rides", [
      { rides: WEEKDAYS.slice(0, rides).map((weekday) => easyRide(weekday, 40)) },
    ]);
    const [first] = plan.weeks;
    const sessions = first.sessions.map((ride) => ({ ...ride, ...group(40), ...change }));
    const start = starts === 0 ? first.start : "1999-01-03";
    return { ...plan, weeks: [{ ...first, start, sessions }] };
  };

  it("covers group rides the athlete named and no others", () => {
    expect(outcomeOf("rides-per-week", week(7), { rules }).result).toBe("pass");
    const sixNamed = { rules: rules.slice(0, 6) };
    expect(textsOf(outcomeOf("rides-per-week", week(7), sixNamed))).toEqual([
      expect.stringContaining("measured 7 sessions, expected at most 6 sessions"),
    ]);
    expect(textsOf(outcomeOf("rides-per-week", week(6), {}))).toEqual([
      expect.stringContaining("measured 6 sessions, expected at most 5 sessions"),
    ]);
  });

  it("counts a day the athlete named once, however many group rides it holds", () => {
    const five = { rules: rules.slice(0, 5) };
    const plan = rideAdded(week(5), 1, TUESDAY, group(40));
    expect(textsOf(outcomeOf("rides-per-week", plan, five))).toEqual([
      expect.stringContaining("measured 6 sessions, expected at most 5 sessions"),
    ]);
  });

  it("does not add the athlete's own rides on top of five", () => {
    const plan = rideAdded(rideAdded(SOUND_PLAN, 2, WEDNESDAY), 2, FRIDAY);
    const oneNamed = rideChanged(plan, 2, SATURDAY, group(60));
    const athlete = { rules: [asked(SATURDAY, 60, "easy")] };
    expect(weeksIn(outcomeOf("rides-per-week", oneNamed, athlete))).toEqual([2]);
  });

  it("depends on the day when the group rides have none", () => {
    const undated = week(6, { date: null });
    expect(outcomeOf("rides-per-week", undated, { rules })).toEqual(missing(DAY));
    expect(outcomeOf("rides-per-week", undated, { rules: rules.slice(0, 5) }).result).toBe("fail");
    expect(outcomeOf("rides-per-week", week(5, { date: null }), {}).result).toBe("pass");
  });

  it("is the same for a week from Monday to Sunday", () => {
    const calendar = (athlete: Partial<AthleteCard>) =>
      outcomeOf("rides-per-calendar-week", week(7, {}, 1), athlete);
    expect(calendar({ rules }).result).toBe("pass");
    expect(textsOf(calendar({ rules: rules.slice(0, 6) }))).toEqual([
      expect.stringContaining("measured 7 sessions, expected at most 6 sessions"),
    ]);
    expect(textsOf(calendar({ rules: rules.slice(0, 2) }))).toEqual([
      expect.stringContaining("measured 7 sessions, expected at most 5 sessions"),
    ]);
  });

  it("lets a group ride and the event keep their day outside the ride days", () => {
    const onWednesday = rideAdded(SOUND_PLAN, 2, WEDNESDAY, group(40));
    const usable = (plan: ScorecardPlan, athlete: Partial<AthleteCard>) =>
      outcomeOf("usable-days", plan, athlete).result;
    expect(usable(onWednesday, { rules: [asked(WEDNESDAY, 40, "easy")] })).toBe("pass");
    expect(usable(onWednesday, { rules: [asked(SATURDAY, 40, "easy")] })).toBe("fail");
    const eventOnFriday = rideAdded(SOUND_PLAN, 4, FRIDAY, event());
    const goal = { kind: "event", date: "1999-01-29" } as const;
    expect(usable(eventOnFriday, { goal })).toBe("pass");
    expect(usable(eventOnFriday, {})).toBe("fail");
    expect(usable(eventOnFriday, EVENT_GOAL)).toBe("fail");
  });
});
