import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { dateAfter } from "../../../src/plan-scorecard/civil-date.js";
import type { ScorecardPlan, Weekday } from "../../../src/plan-scorecard/plan.js";
import { inWeeks, planned } from "../faults/fault.js";
import { PROVING_PLAN } from "../faults/proving-plan.js";
import {
  easyRide,
  eventRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  WEDNESDAY,
  writtenPlan,
  type WrittenRide,
} from "../plans/written-plan.js";
import {
  easy,
  groupRide,
  groupRideRule,
  intervals,
  loadOfEasyMinutes,
  long,
  resultOf,
  riders,
} from "./run-check.js";

const MONDAY = 1;
const event = (weekday: typeof MONDAY | typeof WEDNESDAY | typeof SUNDAY) =>
  eventRide(weekday, "Synthetic Century", 330);

const times = <Item>(count: number, item: Item): Item[] =>
  Array.from({ length: count }, () => item);

const EVENT_ON_MONDAY: Partial<AthleteCard> = {
  goal: { kind: "event", date: "1999-03-29" },
  rideDays: { kind: "flexible" },
};

const [NEW_LAST_WEEK] = writtenPlan("Last week", [
  { rides: [event(MONDAY)], phase: "taper" },
]).weeks;

function withTheEventOnMonday(plan: ScorecardPlan): ScorecardPlan {
  const start = "1999-03-29";
  const last = {
    ...NEW_LAST_WEEK,
    number: 13,
    start,
    end: dateAfter(start, 6),
    sessions: NEW_LAST_WEEK.sessions.map((session) => ({
      ...session,
      id: "week-13-day-1",
      date: start,
    })),
  };
  const weekBefore = inWeeks(
    [12],
    (week) => ({ ...week, sessions: week.sessions.filter(({ role }) => role !== "event") }),
    plan,
  );
  return { ...weekBefore, weeks: [...weekBefore.weeks, last] };
}

describe("the week of the event", () => {
  const depth = (plan: ScorecardPlan) =>
    resultOf("recovery-week-depth", planned(withTheEventOnMonday(plan), EVENT_ON_MONDAY));

  it("is no easier week, also when it holds only the event", () => {
    expect(depth(PROVING_PLAN.plan)).toBe("pass");
  });

  it("does not hide that the easier week before it holds no rides", () => {
    const emptyWeek = inWeeks([12], (week) => ({ ...week, sessions: [] }));
    expect(depth(emptyWeek)).toBe("fail 12");
  });
});

describe("the 4 weeks before an event on the first day of a week", () => {
  it("do not include the week that holds only the event", () => {
    const [early, late] = [intervals(3, 12, 91), intervals(3, 12, 98)];
    const plan = [early, early, early, early, late, late, early, early].map((ride) => [
      ride,
      long(120),
    ]);
    const written = riders([...plan, [event(MONDAY)]], {
      goal: { kind: "event", date: "1999-03-01" },
      eventType: "time-trial",
    });
    expect(resultOf("specific-work-late", written)).toBe("pass");
  });
});

describe("the first week of a plan with the event in it", () => {
  const firstWeek = (minutes: number, eventDate: string) =>
    resultOf(
      "first-week-fits",
      riders([[easyRide(WEDNESDAY, minutes), event(SUNDAY)], [easy(60)]], {
        recentWeeklyMinutes: 300,
        recentWeeklyLoad: loadOfEasyMinutes(300),
        goal: { kind: "event", date: eventDate },
      }),
    );

  it("may be lighter than the recent weeks", () => {
    expect(firstWeek(60, "1999-01-10")).toBe("pass");
    expect(firstWeek(60, "1999-06-06")).toBe("fail 1");
  });

  it("may not be heavier than the recent weeks", () => {
    expect(firstWeek(340, "1999-01-10")).toBe("fail 1");
  });
});

describe("the 7 days up to an event on the only riding day", () => {
  const cutWith = (
    before: readonly WrittenRide[],
    raceWeek: readonly WrittenRide[],
    athlete: Partial<AthleteCard>,
  ) =>
    resultOf(
      "taper-cut",
      riders([...times(3, before), raceWeek], { eventType: "century", ...athlete }),
    );
  const onWednesday = {
    rideDays: { kind: "chosen", weekdays: [WEDNESDAY] },
    goal: { kind: "event", date: "1999-01-27" },
  } as const;

  it("have nothing to ride before the event", () => {
    const week = [easyRide(WEDNESDAY, 150)];
    expect(cutWith(week, [event(WEDNESDAY)], onWednesday)).toBe("pass");
    expect(
      cutWith(week, [event(WEDNESDAY)], { ...onWednesday, rideDays: { kind: "flexible" } }),
    ).toBe("fail 4");
  });

  it("have only the own group ride before the event", () => {
    const club = groupRide(THURSDAY, 75);
    const athlete: Partial<AthleteCard> = {
      rideDays: { kind: "chosen", weekdays: [SUNDAY] },
      rules: [groupRideRule(THURSDAY, 75)],
      goal: { kind: "event", date: "1999-01-31" },
    };
    const week = [club, long(125)];
    expect(cutWith(week, [club, event(SUNDAY)], athlete)).toBe("pass");
    expect(cutWith(week, [event(SUNDAY)], athlete)).toBe("fail 4");
  });

  it("may leave the day before the event free", () => {
    const week = [easy(75), long(125)];
    const athlete = (weekdays: readonly Weekday[]): Partial<AthleteCard> => ({
      rideDays: { kind: "chosen", weekdays },
      goal: { kind: "event", date: "1999-01-31" },
    });
    expect(cutWith(week, [event(SUNDAY)], athlete([SATURDAY, SUNDAY]))).toBe("pass");
    expect(cutWith(week, [event(SUNDAY)], athlete([THURSDAY, SATURDAY, SUNDAY]))).toBe("fail 4");
  });

  it("still have to be lighter than the heaviest week", () => {
    const week = [intervals(3, 12, 91), long(100)];
    const athlete = { goal: { kind: "event", date: "1999-01-31" } } as const;
    expect(cutWith(week, [...week.slice(0, 1), easy(100), event(SUNDAY)], athlete)).toBe("fail 4");
  });
});
