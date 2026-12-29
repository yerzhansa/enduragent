import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import type { Weekday } from "../../../src/plan-scorecard/plan.js";
import {
  easyRide,
  eventRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  type WrittenRide,
} from "../plans/written-plan.js";
import { easy, intervals, loadOfEasyMinutes, long, resultOf, riders } from "./run-check.js";

type Weeks = readonly (readonly WrittenRide[])[];

const times = <Item>(count: number, item: Item): Item[] =>
  Array.from({ length: count }, () => item);

const groupRideOn = (weekday: Weekday, effort: "easy" | "hard"): AthleteRule => ({
  kind: "group-ride",
  weekday,
  minutes: 120,
  effort,
});

const groupRide = (minutes: number): WrittenRide => ({
  ...intervals(3, minutes, 91, SATURDAY),
  name: "Group ride",
  role: "group-ride",
});
const HARD_GROUP_RIDE = groupRideOn(SATURDAY, "hard");

const noHardRidingUntil = (to: string): AthleteRule => ({
  kind: "dates-without-hard",
  from: null,
  to,
});

describe("the athlete's own hard group ride", () => {
  const rules = [HARD_GROUP_RIDE];
  const session = intervals(3, 12, 91);

  it("does not hide, when it gets longer, that the planned rides are a copy", () => {
    const week = (minutes: number) => [session, groupRide(minutes), long(100)];
    const plan = riders([week(10), week(15)], { rules });
    expect(resultOf("weeks-not-copied", plan)).toBe("fail 2");
    expect(resultOf("key-sessions-progress", plan)).toBe("fail 2");
  });

  it("counts as one of the hard days of the week", () => {
    const planned = ([TUESDAY, THURSDAY, SUNDAY] as const).map((day) => intervals(3, 12, 91, day));
    expect(resultOf("hard-days-a-week", riders([planned], { rules }))).toBe("pass");
    expect(resultOf("hard-days-a-week", riders([[...planned, groupRide(12)]], { rules }))).toBe(
      "fail 1",
    );
  });

  it("is no hard ride on a day the athlete keeps free of hard riding", () => {
    const easyPlan = (...more: readonly AthleteRule[]) =>
      riders(times(8, [easyRide(TUESDAY, 60), long(100)]), {
        maxHardSessionsPerWeek: 1,
        rules: [HARD_GROUP_RIDE, ...more],
      });
    const noHardSaturdays = { kind: "weekday-without-hard", weekday: SATURDAY } as const;
    expect(resultOf("hard-session-types", easyPlan())).toBe("not-applicable");
    expect(resultOf("hard-session-types", easyPlan(noHardSaturdays))).toBe("fail plan");
  });
});

describe("the race week", () => {
  const before = [intervals(3, 12, 91), long(100)];
  const raceWeek = (rides: readonly WrittenRide[], rules: readonly AthleteRule[]) =>
    resultOf(
      "taper-keeps-intensity",
      riders([before, before, [...rides, eventRide(SUNDAY, "Synthetic Event", 300)]], {
        rules,
        goal: { kind: "event", date: "1999-01-24" },
        eventType: "century",
      }),
    );

  it("keeps its intensity in the athlete's own hard ride", () => {
    expect(raceWeek([groupRide(12)], [HARD_GROUP_RIDE])).toBe("pass");
    expect(raceWeek([easy(120)], [])).toBe("fail 3");
  });

  it("is not asked for a hard ride when no day may be hard", () => {
    const noHardRaceWeek = { ...noHardRidingUntil("1999-01-24"), from: "1999-01-18" };
    expect(raceWeek([easy(60)], [noHardRaceWeek])).toBe("not-applicable");
  });
});

describe("a block with one week that may be hard", () => {
  it("is not asked for a key session that grows", () => {
    const weeks: Weeks = [
      [intervals(3, 12, 91), long(100)],
      [easyRide(TUESDAY, 60), long(110)],
    ];
    const noHardWeekTwo = { ...noHardRidingUntil("1999-01-17"), from: "1999-01-11" };
    expect(resultOf("key-sessions-progress", riders(weeks))).toBe("fail 2");
    expect(resultOf("key-sessions-progress", riders(weeks, { rules: [noHardWeekTwo] }))).toBe(
      "not-applicable",
    );
  });
});

describe("the places a plan has for hard rides", () => {
  const typesIn = (weeks: number, athlete: Partial<AthleteCard>) =>
    resultOf(
      "hard-session-types",
      riders(times(weeks, [easyRide(TUESDAY, 60), easyRide(WEDNESDAY, 60)]), athlete),
    );

  it("are one for two days in a row", () => {
    const lastWeekOnly = { rules: [noHardRidingUntil("1999-02-21")] };
    const twoDays = (weekdays: readonly Weekday[]) =>
      typesIn(8, { ...lastWeekOnly, rideDays: { kind: "chosen", weekdays } });
    expect(twoDays([TUESDAY, WEDNESDAY])).toBe("not-applicable");
    expect(twoDays([TUESDAY, WEDNESDAY, THURSDAY])).toBe("fail plan");
  });

  it("are not on the days after the event", () => {
    const beforeTheEvent = {
      rules: [noHardRidingUntil("1999-02-28")],
      goal: { kind: "event", date: "1999-02-28" },
    } as const;
    expect(typesIn(10, beforeTheEvent)).toBe("not-applicable");
    expect(typesIn(10, { rules: beforeTheEvent.rules })).toBe("fail plan");
  });
});

describe("the time an athlete has", () => {
  const ENDURANCE = { goal: { kind: "focus", focus: "endurance", weeks: 2 } } as const;
  const upTo90 = ([TUESDAY, WEDNESDAY, THURSDAY, SATURDAY] as const).map(
    (weekday): AthleteRule => ({ kind: "weekday-minutes", weekday, minutes: 90 }),
  );

  it("holds no planned long ride on the day of a group ride", () => {
    const weeks: Weeks = [[easy(90)], [easy(90)]];
    const growthWith = (rules: readonly AthleteRule[]) =>
      resultOf("long-ride-grows", riders(weeks, { ...ENDURANCE, rules }));
    expect(growthWith(upTo90)).toBe("fail 2");
    expect(growthWith([...upTo90, groupRideOn(SUNDAY, "easy")])).toBe("not-applicable");
  });

  it("is not asked for more after a long ride that already fills it", () => {
    const rides: Weeks = [[long(120)], [long(100)]];
    const growthUpTo = (longestRideMinutes: number) =>
      resultOf("long-ride-grows", riders(rides, { ...ENDURANCE, longestRideMinutes }));
    expect(growthUpTo(120)).toBe("not-applicable");
    expect(growthUpTo(240)).toBe("fail 2");
  });

  it("is full with the most rides a week may have, one on each day", () => {
    const days: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];
    const hourADay = (rides: number) => {
      const week = days.slice(0, rides).map((weekday) => easyRide(weekday, 60));
      return resultOf(
        "load-rises",
        riders([week, week, [easyRide(TUESDAY, 60)], week], {
          rideDays: { kind: "flexible" },
          longestRideMinutes: 60,
        }),
      );
    };
    expect(hourADay(5)).toBe("not-applicable");
    expect(hourADay(4)).toBe("fail 4");
  });

  it("excuses a first week below the recent weeks when the week fills it", () => {
    const firstWeek = (weeklyMinutesLimit: number) =>
      resultOf(
        "first-week-fits",
        riders([[easy(90), long(110)]], {
          weeklyMinutesLimit,
          recentWeeklyMinutes: 300,
          recentWeeklyLoad: loadOfEasyMinutes(300),
        }),
      );
    expect(firstWeek(200)).toBe("pass");
    expect(firstWeek(300)).toBe("fail 1");
  });
});
