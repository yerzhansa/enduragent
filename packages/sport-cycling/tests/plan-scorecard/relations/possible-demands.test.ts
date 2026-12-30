import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import {
  climbingHasLongerEfforts,
  eventIsInThePlan,
  fitnessTestIsPlanned,
  flexibleRidesHaveNoDay,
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
import { SOUND_PLAN, startedLater } from "../plans/sound-plan.js";
import { SATURDAY, SUNDAY, THURSDAY, TUESDAY } from "../plans/written-plan.js";
import { judge, type Answers } from "./judge-pair.js";

const LAST_DAY = "1999-01-31";
const MONDAY = 1;
const WORKING_DAYS: readonly Weekday[] = [1, 2, 3, 4, 5];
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
const easyTuesday = groupRide(TUESDAY, 60, "easy");
const easyThursday = groupRide(THURSDAY, 60, "easy");
const hardTuesday = groupRide(TUESDAY, 60, "hard");
const toThursday = [[groupRide(TUESDAY, 60, "easy")], [groupRide(THURSDAY, 60, "easy")]] as const;
const eventOn = (date: string) => ({ goal: { kind: "event", date } }) as const;
const lastWeekOnly = (closedUntil: (to: string) => AthleteRule) => ({
  ...eventOn(LAST_DAY),
  weeklyMinutesLimit: 180,
  longestRideMinutes: 180,
  rules: [closedUntil("1999-01-24")],
});
const oneMoreHard = [{ maxHardSessionsPerWeek: 1 }, { maxHardSessionsPerWeek: 2 }] as const;
const minutesTwice = (key: "weeklyMinutesLimit" | "longestRideMinutes") => (minutes: number) =>
  [{ [key]: minutes }, { [key]: 2 * minutes }] as const;
const hoursFrom = minutesTwice("weeklyMinutesLimit");
const longestFrom = minutesTwice("longestRideMinutes");
const oneMoreDay = (days: readonly Weekday[], added: Weekday) =>
  [{ rideDays: chosen(...days) }, { rideDays: chosen(...days, added) }] as const;
const everyDayUpTo = (minutes: number): AthleteRule => ({
  kind: "dates-minutes",
  ...everyDay,
  minutes,
});
const blocked = (weekday: Weekday): AthleteRule => ({ kind: "weekday-blocked", weekday });
const shortGroupRide = (weekday: Weekday) => groupRide(weekday, 30, "easy");
const tenMinutes = (weekday: Weekday): AthleteRule => ({
  kind: "weekday-minutes",
  weekday,
  minutes: 10,
});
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
    "a longer group ride: its day allows almost no more minutes",
    longerGroupRideIsKept,
    rules(...toLonger, [{ kind: "weekday-minutes", weekday: TUESDAY, minutes: 31 }]),
    rules(...toLonger, [{ kind: "weekday-minutes", weekday: TUESDAY, minutes: 32 }]),
  ],
  [
    "a longer group ride: the weekly hours hold almost no more minutes",
    longerGroupRideIsKept,
    both({ weeklyMinutesLimit: 31 }, { rules: toLonger[0] }, { rules: toLonger[1] }),
    both({ weeklyMinutesLimit: 32 }, { rules: toLonger[0] }, { rules: toLonger[1] }),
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
    "time off: it closes only days without a ride",
    timeOffGivesLessRiding,
    rules([], [daysOff("1999-01-04", "1999-01-04")]),
    rules([], [daysOff("1999-01-04", "1999-01-05")]),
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
    "longer efforts: the hard group ride leaves no time for a hard ride",
    climbingHasLongerEfforts,
    both({ weeklyMinutesLimit: 67, maxHardSessionsPerWeek: 2, rules: [hardTuesday] }),
    both({ weeklyMinutesLimit: 68, maxHardSessionsPerWeek: 2, rules: [hardTuesday] }),
  ],
  [
    "rides without a day: the group ride takes all weekly hours",
    flexibleRidesHaveNoDay,
    both({ weeklyMinutesLimit: 60, rideDays: flexible, rules: [easyTuesday] }),
    both({ weeklyMinutesLimit: 61, rideDays: flexible, rules: [easyTuesday] }),
  ],
  [
    "rides without a day: five group rides take every ride of the week",
    flexibleRidesHaveNoDay,
    both({ rideDays: flexible, rules: WORKING_DAYS.map(shortGroupRide) }),
    both({ rideDays: flexible, rules: WORKING_DAYS.slice(1).map(shortGroupRide) }),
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
    both({ rideDays: chosen(THURSDAY, SATURDAY) }, ...oneMoreHard),
  ],
  [
    "a second hard session: an easy group ride takes the other ride day",
    moreHardSessionsAreUsed,
    both({ rideDays: chosen(TUESDAY, SATURDAY), rules: [easyTuesday] }, ...oneMoreHard),
    both({ rideDays: chosen(TUESDAY, THURSDAY, SATURDAY), rules: [easyTuesday] }, ...oneMoreHard),
  ],
  [
    "a second hard session: the easy group ride is on a day without other rides",
    moreHardSessionsAreUsed,
    both({ rideDays: chosen(SATURDAY), rules: [groupRide(THURSDAY, 30, "easy")] }, ...oneMoreHard),
    both({ rideDays: chosen(SATURDAY), rules: [groupRide(THURSDAY, 7, "hard")] }, ...oneMoreHard),
  ],
  [
    "a second hard session: it is too close to the first one of the next week",
    moreHardSessionsAreUsed,
    both({ rideDays: chosen(MONDAY, SUNDAY), rules: [noHardUntil("1999-01-04")] }, ...oneMoreHard),
    both({ rideDays: chosen(MONDAY, SUNDAY) }, ...oneMoreHard),
  ],
  [
    "a second hard session: the only ride day is beside the hard group ride",
    moreHardSessionsAreUsed,
    both({ rideDays: chosen(MONDAY), rules: [hardTuesday] }, ...oneMoreHard),
    both({ rideDays: chosen(THURSDAY), rules: [hardTuesday] }, ...oneMoreHard),
  ],
  [
    "a second hard session: hard group rides already use up the new limit",
    moreHardSessionsAreUsed,
    both({ rules: [hardTuesday, groupRide(SUNDAY, 60, "hard")] }, ...oneMoreHard),
    both({ rules: [hardTuesday, groupRide(SUNDAY, 60, "easy")] }, ...oneMoreHard),
  ],
  [
    "a second hard session: the group rides leave no time for it",
    moreHardSessionsAreUsed,
    both({ weeklyMinutesLimit: 67, rules: [hardTuesday] }, ...oneMoreHard),
    both({ weeklyMinutesLimit: 68, rules: [hardTuesday] }, ...oneMoreHard),
  ],
  [
    "a second hard session: five group rides take every ride of the week",
    moreHardSessionsAreUsed,
    both(
      { rideDays: flexible, rules: ([1, 2, 4, 5, 6] as const).map(shortGroupRide) },
      ...oneMoreHard,
    ),
    both({ rideDays: flexible, rules: ([1, 2, 4] as const).map(shortGroupRide) }, ...oneMoreHard),
  ],
  [
    "a second hard session: only the week of the event may be hard, and its event may be short",
    moreHardSessionsAreUsed,
    both({ ...lastWeekOnly(noHardUntil), rideDays: chosen(TUESDAY) }, ...oneMoreHard),
    both({ ...lastWeekOnly(noHardUntil), rideDays: chosen(TUESDAY, THURSDAY) }, ...oneMoreHard),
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
    "more hours: five rides already hold almost all of the new time",
    moreHoursGiveMoreRiding,
    both({ rideDays: flexible }, ...hoursFrom(858)),
    both({ rideDays: flexible }, ...hoursFrom(857)),
  ],
  [
    "more hours: a limit takes the time that they would give",
    moreHoursGiveMoreRiding,
    both({ rules: [everyDayUpTo(94)] }, ...hoursFrom(360)),
    both({ rules: [everyDayUpTo(95)] }, ...hoursFrom(360)),
  ],
  [
    "more hours: the athlete may ride on no more days",
    moreHoursGiveMoreRiding,
    both({ rules: [blocked(TUESDAY), blocked(SATURDAY)] }, ...hoursFrom(360)),
    both({ rules: [{ kind: "weekday-without-hard", weekday: SATURDAY }] }, ...hoursFrom(360)),
  ],
  [
    "more hours: a short group ride takes a day",
    moreHoursGiveMoreRiding,
    both({ rideDays: chosen(TUESDAY, SUNDAY), rules: [easyTuesday] }, ...hoursFrom(230)),
    both({ rideDays: chosen(THURSDAY, SUNDAY), rules: [easyTuesday] }, ...hoursFrom(230)),
  ],
  [
    "more hours: the group ride and the ride day already hold almost all of the new time",
    moreHoursGiveMoreRiding,
    both({ rideDays: chosen(SUNDAY), rules: [easyTuesday] }, ...hoursFrom(229)),
    both({ rideDays: chosen(SUNDAY), rules: [easyTuesday] }, ...hoursFrom(228)),
  ],
  [
    "more hours: the ride day is full, and no event on another day takes more time",
    moreHoursGiveMoreRiding,
    both({ rideDays: chosen(TUESDAY) }, ...hoursFrom(180)),
    both({ rideDays: chosen(TUESDAY), ...eventOn(LAST_DAY) }, ...hoursFrom(180)),
  ],
  [
    "more hours: five short group rides take every ride of the week",
    moreHoursGiveMoreRiding,
    both({ rules: WORKING_DAYS.map(shortGroupRide) }, ...hoursFrom(150)),
    both({ rules: WORKING_DAYS.slice(1).map(shortGroupRide) }, ...hoursFrom(150)),
  ],
  [
    "more hours: the five longest days already hold almost all of the new time",
    moreHoursGiveMoreRiding,
    both(
      { rideDays: flexible, rules: WORKING_DAYS.slice(0, 3).map(tenMinutes) },
      ...hoursFrom(700),
    ),
    both(
      { rideDays: flexible, rules: WORKING_DAYS.slice(0, 2).map(tenMinutes) },
      ...hoursFrom(700),
    ),
  ],
  [
    "one more ride day: the athlete already has five",
    moreRideDaysGiveMoreRiding,
    both({ weeklyMinutesLimit: 1000 }, ...oneMoreDay([1, 2, 3, 4, 5], 6)),
    both({ weeklyMinutesLimit: 1000 }, ...oneMoreDay([1, 2, 3, 4], 5)),
  ],
  [
    "one more ride day: the ride days already hold almost all hours",
    moreRideDaysGiveMoreRiding,
    both({ weeklyMinutesLimit: 377 }, ...oneMoreDay([TUESDAY, SUNDAY], THURSDAY)),
    both({ weeklyMinutesLimit: 378 }, ...oneMoreDay([TUESDAY, SUNDAY], THURSDAY)),
  ],
  [
    "one more ride day: the new day is blocked",
    moreRideDaysGiveMoreRiding,
    both({ rules: [blocked(THURSDAY)] }, ...oneMoreDay([SUNDAY], THURSDAY)),
    both({ rules: [blocked(TUESDAY)] }, ...oneMoreDay([SUNDAY], THURSDAY)),
  ],
  [
    "one more ride day: a group ride already takes the new day",
    moreRideDaysGiveMoreRiding,
    both({ rules: [easyTuesday] }, ...oneMoreDay([SUNDAY], TUESDAY)),
    both({ rules: [easyTuesday] }, ...oneMoreDay([SUNDAY], THURSDAY)),
  ],
  [
    "a longer long ride: it already takes almost half of the weekly hours",
    longerLongestRideIsUsed,
    both({ weeklyMinutesLimit: 240 }, ...longestFrom(115)),
    both({ weeklyMinutesLimit: 240 }, ...longestFrom(114)),
  ],
  [
    "a longer long ride: every day has a limit of its own",
    longerLongestRideIsUsed,
    both({ rules: [everyDayUpTo(62)] }, ...longestFrom(60)),
    both({ rules: [everyDayUpTo(63)] }, ...longestFrom(60)),
  ],
  [
    "a longer long ride: the group ride leaves no time for it",
    longerLongestRideIsUsed,
    both({ rules: [groupRide(TUESDAY, 60, "easy")], weeklyMinutesLimit: 122 }, ...longestFrom(60)),
    both({ rules: [groupRide(TUESDAY, 60, "easy")], weeklyMinutesLimit: 126 }, ...longestFrom(60)),
  ],
  [
    "a longer long ride: only the week of the event is open, and its event may be short",
    longerLongestRideIsUsed,
    both({ ...lastWeekOnly(blockedUntil), weeklyMinutesLimit: 124 }, ...longestFrom(60)),
    both({ ...lastWeekOnly(blockedUntil), weeklyMinutesLimit: 160 }, ...longestFrom(60)),
  ],
  [
    "a longer long ride: two group rides leave no time for it",
    longerLongestRideIsUsed,
    both({ rules: [easyTuesday, easyThursday], weeklyMinutesLimit: 170 }, ...longestFrom(60)),
    both({ rules: [easyTuesday, easyThursday], weeklyMinutesLimit: 190 }, ...longestFrom(60)),
  ],
  [
    "a longer long ride: the group ride already takes all weekly hours",
    longerLongestRideIsUsed,
    both(
      { rules: [groupRide(TUESDAY, 300, "easy")], weeklyMinutesLimit: 120 },
      ...longestFrom(120),
    ),
    both(
      { rules: [groupRide(TUESDAY, 300, "easy")], weeklyMinutesLimit: 126 },
      ...longestFrom(120),
    ),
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

describe("a plan that loses weeks", () => {
  it("does not excuse itself, because both answers are measured on the same weeks", () => {
    const halfAsLong = { ...SOUND_PLAN, weeks: SOUND_PLAN.weeks.slice(0, 2) };
    const moreHours = both({}, ...hoursFrom(360));
    expect(judge(moreHoursGiveMoreRiding, SOUND_PLAN, halfAsLong, moreHours).result).toBe("fail");
  });
});

describe("a pair whose plans start on different days", () => {
  const LATE = startedLater(SOUND_PLAN, 6);
  const waits: AthleteRule = daysOff("1999-01-03", "1999-01-09");
  const oneDayLater = both(
    { rules: [waits] },
    ...startOn("1998-12-30", "1999-01-03", "1999-01-04"),
  );

  it("is not asked for a later start when the promised start is earlier", () => {
    expect(judge(planStartsLater, LATE, SOUND_PLAN, oneDayLater).result).toBe("not-applicable");
  });

  it("is still asked for one when the new plan does not keep the promised start", () => {
    const tooEarly = startedLater(SOUND_PLAN, -1);
    expect(judge(planStartsLater, LATE, tooEarly, oneDayLater).result).toBe("fail");
  });

  it("passes when the plan starts later, as promised", () => {
    const later = both({}, ...startOn("1998-12-30", "1999-01-04", "1999-01-10"));
    expect(judge(planStartsLater, SOUND_PLAN, LATE, later).result).toBe("pass");
  });

  it("is not asked for less riding by time off, which one with the same start is", () => {
    const timeOff = rules([], [daysOff("1999-01-04", "1999-01-17")]);
    const moved = startedLater(SOUND_PLAN, 14);
    expect(judge(timeOffGivesLessRiding, SOUND_PLAN, moved, timeOff).result).toBe("not-applicable");
    expect(judge(timeOffGivesLessRiding, SOUND_PLAN, SOUND_PLAN, timeOff).result).toBe("fail");
  });

  it("is not asked for more riding by one more ride day, which one with the same start is", () => {
    const oneMore = both({}, ...oneMoreDay([SUNDAY], THURSDAY));
    const earlier = startedLater(SOUND_PLAN, -7);
    expect(judge(moreRideDaysGiveMoreRiding, SOUND_PLAN, earlier, oneMore).result).toBe(
      "not-applicable",
    );
    expect(judge(moreRideDaysGiveMoreRiding, SOUND_PLAN, SOUND_PLAN, oneMore).result).toBe("fail");
  });
});
