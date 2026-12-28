import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import {
  climbingHasLongerEfforts,
  eventIsInThePlan,
  fitnessTestIsPlanned,
  groupRideFollowsItsDay,
  hardGroupRideIsHard,
  longerGroupRideIsKept,
  longerLongestRideIsUsed,
  moreHardSessionsAreUsed,
  moreHoursGiveMoreRiding,
  moreRideDaysGiveMoreRiding,
  planStartsLater,
  timeOffGivesLessRiding,
} from "../../../src/plan-scorecard/relations/must-change.js";
import type { PairRule } from "../../../src/plan-scorecard/relations/pair-rule.js";
import type { Effort, Weekday } from "../../../src/plan-scorecard/plan.js";
import { SOUND_PLAN } from "../plans/sound-plan.js";
import { SATURDAY, SUNDAY, THURSDAY, TUESDAY } from "../plans/written-plan.js";
import { judge, type Answers } from "./judge-pair.js";

const LAST_DAY = "1999-01-31";
const everyDay = { from: null, to: null } as const;

const groupRide = (weekday: Weekday, minutes: number, effort: Effort): AthleteRule => ({
  kind: "group-ride",
  weekday,
  minutes,
  effort,
});
const noHardUntil = (to: string | null): AthleteRule => ({
  kind: "dates-without-hard",
  from: null,
  to,
});
const blockedUntil = (to: string | null): AthleteRule => ({
  kind: "dates-blocked",
  from: null,
  to,
});
const daysOff = (from: string, to: string): AthleteRule => ({ kind: "dates-blocked", from, to });

const rules = (
  before: readonly AthleteRule[],
  after: readonly AthleteRule[],
  both: readonly AthleteRule[] = [],
): Answers => ({ before: { rules: [...both, ...before] }, after: { rules: [...both, ...after] } });

const both = (answers: Partial<AthleteCard>, before = {}, after = {}): Answers => ({
  before: { ...answers, ...before },
  after: { ...answers, ...after },
});

const flexible: AthleteCard["rideDays"] = { kind: "flexible" };
const chosen = (...weekdays: Weekday[]): AthleteCard["rideDays"] => ({ kind: "chosen", weekdays });

const toHard = [[groupRide(TUESDAY, 60, "easy")], [groupRide(TUESDAY, 60, "hard")]] as const;
const toLonger = [[groupRide(TUESDAY, 30, "easy")], [groupRide(TUESDAY, 90, "easy")]] as const;
const toThursday = [[groupRide(TUESDAY, 60, "easy")], [groupRide(THURSDAY, 60, "easy")]] as const;
const eventOn = (date: string) => ({ goal: { kind: "event", date } }) as const;
const oneMoreHard = [{ maxHardSessionsPerWeek: 1 }, { maxHardSessionsPerWeek: 2 }] as const;
const testFirst = [{ testFirst: false }, { testFirst: true }] as const;
const startOn = (today: string, before: string, after: string) =>
  [
    { today, chosenStart: before },
    { today, chosenStart: after },
  ] as const;

const CASES: readonly (readonly [string, PairRule, Answers, Answers])[] = [
  [
    "a hard group ride: every date of its weekday is kept free of hard riding",
    hardGroupRideIsHard,
    rules(...toHard, [noHardUntil(LAST_DAY)]),
    rules(...toHard, [noHardUntil("1999-01-25")]),
  ],
  [
    "a hard group ride: its weekday is blocked",
    hardGroupRideIsHard,
    rules(...toHard, [{ kind: "weekday-blocked", weekday: TUESDAY }]),
    rules(...toHard, [{ kind: "weekday-blocked", weekday: THURSDAY }]),
  ],
  [
    "a hard group ride: the weekday already had a hard one",
    hardGroupRideIsHard,
    rules(...toHard, [groupRide(TUESDAY, 90, "hard")]),
    rules(...toHard, [groupRide(TUESDAY, 90, "easy")]),
  ],
  [
    "a group ride on another day: that day is blocked",
    groupRideFollowsItsDay,
    rules(...toThursday, [{ kind: "weekday-blocked", weekday: THURSDAY }]),
    rules(...toThursday, [{ kind: "weekday-blocked", weekday: SATURDAY }]),
  ],
  [
    "a longer group ride: its day allows no more minutes",
    longerGroupRideIsKept,
    rules(...toLonger, [{ kind: "weekday-minutes", weekday: TUESDAY, minutes: 30 }]),
    rules(...toLonger, [{ kind: "weekday-minutes", weekday: TUESDAY, minutes: 31 }]),
  ],
  [
    "time off: it closes no day of the plan",
    timeOffGivesLessRiding,
    rules([daysOff("1999-02-10", "1999-02-12")], [daysOff("1999-02-01", "1999-02-12")]),
    rules([daysOff("1999-02-10", "1999-02-12")], [daysOff(LAST_DAY, "1999-02-12")]),
  ],
  [
    "time off: it closes only days after the event",
    timeOffGivesLessRiding,
    both(eventOn("1999-01-30"), {}, { rules: [daysOff(LAST_DAY, LAST_DAY)] }),
    both(eventOn("1999-01-30"), {}, { rules: [daysOff("1999-01-30", LAST_DAY)] }),
  ],
  [
    "time off: the days were closed before",
    timeOffGivesLessRiding,
    rules([], [daysOff("1999-01-05", "1999-01-12")], [daysOff("1999-01-04", "1999-01-12")]),
    rules([], [daysOff("1999-01-05", "1999-01-12")], [daysOff("1999-01-06", "1999-01-12")]),
  ],
  [
    "the event: its day is blocked",
    eventIsInThePlan,
    { after: { ...eventOn(LAST_DAY), rules: [daysOff(LAST_DAY, LAST_DAY)] } },
    { after: { ...eventOn(LAST_DAY), rules: [daysOff("1999-01-30", "1999-01-30")] } },
  ],
  [
    "longer efforts: no day may be hard",
    climbingHasLongerEfforts,
    both({ rules: [noHardUntil(null)] }),
    both({ rules: [noHardUntil("1999-01-30")] }),
  ],
  [
    "longer efforts: no day is long enough for a hard ride",
    climbingHasLongerEfforts,
    both({ rules: [{ kind: "dates-minutes", ...everyDay, minutes: 7 }] }),
    both({ rules: [{ kind: "dates-minutes", ...everyDay, minutes: 8 }] }),
  ],
  [
    "a second hard session: the week has one ride day",
    moreHardSessionsAreUsed,
    both({ rideDays: chosen(TUESDAY) }, ...oneMoreHard),
    both({ rideDays: chosen(TUESDAY, THURSDAY) }, ...oneMoreHard),
  ],
  [
    "a second hard session: both ride days are neighbours",
    moreHardSessionsAreUsed,
    both({ rideDays: chosen(SATURDAY, SUNDAY) }, ...oneMoreHard),
    both({ rideDays: chosen(SATURDAY), rules: [groupRide(4, 30, "easy")] }, ...oneMoreHard),
  ],
  [
    "a fitness test: no day can hold it",
    fitnessTestIsPlanned,
    both({ longestRideMinutes: 59 }, ...testFirst),
    both({ longestRideMinutes: 60 }, ...testFirst),
  ],
  [
    "a later start: both starts lead to the same first open week",
    planStartsLater,
    both(
      { rules: [blockedUntil("1999-01-03")] },
      ...startOn("1998-12-20", "1998-12-21", "1998-12-28"),
    ),
    both({}, ...startOn("1998-12-20", "1998-12-21", "1998-12-28")),
  ],
  [
    "more hours: five rides already fill the old hours",
    moreHoursGiveMoreRiding,
    both({ rideDays: flexible }, { weeklyMinutesLimit: 900 }, { weeklyMinutesLimit: 1800 }),
    both({ rideDays: flexible }, { weeklyMinutesLimit: 899 }, { weeklyMinutesLimit: 1798 }),
  ],
  [
    "one more ride day: the athlete already has five",
    moreRideDaysGiveMoreRiding,
    both(
      { weeklyMinutesLimit: 1000 },
      { rideDays: chosen(1, 2, 3, 4, 5) },
      { rideDays: chosen(1, 2, 3, 4, 5, 6) },
    ),
    both(
      { weeklyMinutesLimit: 1000 },
      { rideDays: chosen(1, 2, 3, 4) },
      { rideDays: chosen(1, 2, 3, 4, 5) },
    ),
  ],
  [
    "one more ride day: the ride days already hold the hours",
    moreRideDaysGiveMoreRiding,
    both({ weeklyMinutesLimit: 360 }, { rideDays: chosen(2, 7) }, { rideDays: chosen(2, 4, 7) }),
    both({ weeklyMinutesLimit: 361 }, { rideDays: chosen(2, 7) }, { rideDays: chosen(2, 4, 7) }),
  ],
  [
    "a longer long ride: it already takes half of the weekly hours",
    longerLongestRideIsUsed,
    both({ weeklyMinutesLimit: 240 }, { longestRideMinutes: 120 }, { longestRideMinutes: 240 }),
    both({ weeklyMinutesLimit: 240 }, { longestRideMinutes: 119 }, { longestRideMinutes: 238 }),
  ],
];

describe("a reaction that no plan could show", () => {
  it.each(CASES)("is not asked for: %s", (_name, rule, impossible) => {
    expect(judge(rule, SOUND_PLAN, SOUND_PLAN, impossible).result).toBe("not-applicable");
  });

  it.each(CASES)("is asked for as soon as one plan could: %s", (_name, rule, _none, possible) => {
    expect(judge(rule, SOUND_PLAN, SOUND_PLAN, possible).result).toBe("fail");
  });
});
