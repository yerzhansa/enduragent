import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import type { PlanSession } from "../../../src/plan-scorecard/plan.js";
import { PROMISE_CHECKS } from "../../../src/plan-scorecard/promises/index.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { inWeeks, lasting, longerWeeks, planned } from "../faults/fault.js";
import {
  eventRide,
  SUNDAY,
  THURSDAY,
  WEDNESDAY,
  type WrittenPlan,
  type WrittenRide,
} from "../plans/written-plan.js";
import {
  daysOff,
  easy,
  groupRide,
  groupRideRule,
  intervals,
  loadOfEasyMinutes,
  long,
  resultOf,
  riders,
  upTo,
} from "./run-check.js";

type Weeks = readonly (readonly WrittenRide[])[];

interface Situation {
  readonly when: string;
  readonly checkId: string;
  readonly good: WrittenPlan;
  readonly faulty: WrittenPlan;
  readonly failsIn: string;
}

const brokenPromisesOf = ({ plan, athlete }: WrittenPlan) =>
  PROMISE_CHECKS.filter(
    (check) => check.run(plan, athlete, PROVISIONAL_THRESHOLDS).result === "fail",
  ).map(({ id }) => id);

const EASY_WEEKS_OF_300 = {
  recentWeeklyMinutes: 300,
  recentWeeklyLoad: loadOfEasyMinutes(300),
};

const century = eventRide(SUNDAY, "Synthetic Century", 330);
const eventOn = (date: string): Partial<AthleteCard> => ({
  goal: { kind: "event", date },
  eventType: "century",
});
const onlySundays = { rideDays: { kind: "chosen", weekdays: [SUNDAY] } } as const;

const provingPlanUpTo = (minutes: number, from: string, to: string, weeks: readonly number[]) => {
  const rules = [upTo(minutes, from, to)];
  const fits = (session: PlanSession) =>
    session.role !== "event" && session.minutes > minutes ? lasting(session, minutes - 1) : session;
  const shorter = inWeeks(weeks, (week) => ({ ...week, sessions: week.sessions.map(fits) }));
  return { rules, shorter };
};

const WEEK_FIVE_OFF = provingPlanUpTo(60, "1999-02-01", "1999-02-07", [5]);
const WEEK_SIX_OFF = provingPlanUpTo(60, "1999-02-08", "1999-02-14", [6]);
const WEEK_TEN_SHORT = provingPlanUpTo(60, "1999-03-08", "1999-03-14", [10]);

const offUntil = (date: string): AthleteRule => daysOff("1999-03-22", date);

const withoutRidesUntil = (date: string) =>
  inWeeks([12], (week) => ({
    ...week,
    sessions: week.sessions.filter((session) => session.date !== null && session.date > date),
  }));

const club = groupRide(THURSDAY, 200);
const clubRule = groupRideRule(THURSDAY, 200);
const clubAnd = (minutes: number) => [club, easy(minutes)];
const onlyClub = [club];
const clubWeeks = (weeks: Weeks) => riders(weeks, { rules: [clubRule], maxHardSessionsPerWeek: 0 });
const clubTaper = (lastWeek: readonly WrittenRide[], rules = [clubRule]) =>
  riders([clubAnd(80), clubAnd(85), clubAnd(90), lastWeek], { rules, ...eventOn("1999-01-31") });

const sundays = (...minutes: readonly number[]) =>
  riders(
    minutes.map((each) => [long(each)]),
    onlySundays,
  );

const nextToAHardClubRide = (...weeks: Weeks) =>
  riders(
    weeks.map((rides) => [{ ...club, steps: null }, ...rides]),
    { rules: [groupRideRule(THURSDAY, 200, "hard")] },
  );

const WITHOUT_WEEKS_TEN_AND_ELEVEN = inWeeks([10, 11], (week) => ({ ...week, sessions: [] }));

const SHORT_RACE_WEEK = inWeeks([12], (week) => ({
  ...week,
  sessions: week.sessions.map((session) =>
    session.role === "event" ? session : lasting(session, 55),
  ),
}));

const SITUATIONS: readonly Situation[] = [
  {
    when: "the first week lies in the 7 days before an event in week 2",
    checkId: "first-week-fits",
    good: riders([[easy(60), long(75)], [eventRide(WEDNESDAY, "Synthetic Century", 330)]], {
      ...eventOn("1999-01-13"),
      ...EASY_WEEKS_OF_300,
    }),
    faulty: riders([[easy(40), long(50)], [eventRide(WEDNESDAY, "Synthetic Century", 330)]], {
      ...eventOn("1999-01-13"),
      ...EASY_WEEKS_OF_300,
    }),
    failsIn: "fail 1",
  },
  {
    when: "the first week is the first taper step of an ultra",
    checkId: "first-week-fits",
    good: riders([[easy(80), long(100)], [century]], {
      ...eventOn("1999-01-17"),
      eventType: "ultra",
      ...EASY_WEEKS_OF_300,
    }),
    faulty: riders([[easy(80), long(100)], [century]], {
      ...eventOn("1999-01-17"),
      ...EASY_WEEKS_OF_300,
    }),
    failsIn: "fail 1",
  },
  {
    when: "a limit makes the first loading week of a block light",
    checkId: "load-rises",
    good: planned(WEEK_FIVE_OFF.shorter, { rules: WEEK_FIVE_OFF.rules }),
    faulty: planned(longerWeeks([7], 0.9, WEEK_FIVE_OFF.shorter), { rules: WEEK_FIVE_OFF.rules }),
    failsIn: "fail 7",
  },
  {
    when: "a limit makes a loading week in the middle of a block light",
    checkId: "load-rises",
    good: planned(WEEK_SIX_OFF.shorter, { rules: WEEK_SIX_OFF.rules }),
    faulty: planned(longerWeeks([10], 0.8, WEEK_SIX_OFF.shorter), { rules: WEEK_SIX_OFF.rules }),
    failsIn: "fail 10",
  },
  {
    when: "days off come just before a loading week",
    checkId: "load-ramp",
    good: riders([[easy(60), long(150)], [], [easy(60), long(160)]], {
      rules: [daysOff("1999-01-11", "1999-01-17")],
    }),
    faulty: riders([[easy(60), long(150)], [], [easy(60), long(200)]], {
      rules: [daysOff("1999-01-11", "1999-01-17")],
    }),
    failsIn: "fail 3",
  },
  {
    when: "a limit makes the week before the taper light",
    checkId: "taper-length",
    good: planned(WEEK_TEN_SHORT.shorter, { rules: WEEK_TEN_SHORT.rules }),
    faulty: planned(longerWeeks([9], 0.6, WEEK_TEN_SHORT.shorter), { rules: WEEK_TEN_SHORT.rules }),
    failsIn: "fail 8",
  },
  {
    when: "days off take the two whole weeks before race week",
    checkId: "taper-length",
    good: planned(WITHOUT_WEEKS_TEN_AND_ELEVEN, { rules: [daysOff("1999-03-08", "1999-03-21")] }),
    faulty: planned(WITHOUT_WEEKS_TEN_AND_ELEVEN),
    failsIn: "fail 10",
  },
  {
    when: "a limit leaves too little room for a long ride 14 to 21 days before the event",
    checkId: "long-ride-peak",
    good: planned(provingPlanUpTo(90, "1999-03-07", "1999-03-14", [9, 10]).shorter, {
      rules: [upTo(90, "1999-03-07", "1999-03-14")],
    }),
    faulty: planned(provingPlanUpTo(60, "1999-03-07", "1999-03-14", [9, 10]).shorter, {
      rules: [upTo(90, "1999-03-07", "1999-03-14")],
    }),
    failsIn: "fail 7",
  },
  {
    when: "a limit leaves less time in race week",
    checkId: "taper-cut",
    good: planned(SHORT_RACE_WEEK, { rules: [upTo(60, "1999-03-22", "1999-03-27")] }),
    faulty: planned(SHORT_RACE_WEEK),
    failsIn: "fail 12",
  },
  {
    when: "days off leave only the day before the event for a hard ride",
    checkId: "taper-keeps-intensity",
    good: planned(withoutRidesUntil("1999-03-26"), { rules: [offUntil("1999-03-26")] }),
    faulty: planned(withoutRidesUntil("1999-03-26"), { rules: [offUntil("1999-03-24")] }),
    failsIn: "fail 12",
  },
  {
    when: "the own group ride is most of a week",
    checkId: "recovery-weeks-exist",
    good: clubWeeks([clubAnd(60), clubAnd(65), clubAnd(70), onlyClub, clubAnd(65), clubAnd(70)]),
    faulty: clubWeeks([60, 65, 70, 50, 65, 70].map(clubAnd)),
    failsIn: "fail 5",
  },
  {
    when: "an easier week holds only the own group ride",
    checkId: "load-rises",
    good: clubWeeks([clubAnd(60), clubAnd(70), onlyClub, clubAnd(70)]),
    faulty: clubWeeks([clubAnd(60), clubAnd(70), clubAnd(20), clubAnd(70)]),
    failsIn: "fail 3",
  },
  {
    when: "the own group ride is most of the race week",
    checkId: "taper-cut",
    good: clubTaper([club, century]),
    faulty: clubTaper([club, easy(60), century]),
    failsIn: "fail 4",
  },
  {
    when: "the athlete rides one day a week",
    checkId: "long-ride-jump",
    good: sundays(120, 135, 150),
    faulty: sundays(120, 135, 175),
    failsIn: "fail 3",
  },
  {
    when: "each block has one loading week",
    checkId: "weeks-not-copied",
    good: riders([
      [intervals(3, 12, 91), long(120)],
      [easy(60)],
      [intervals(3, 14, 91), long(120)],
      [easy(60)],
    ]),
    faulty: riders([
      [intervals(3, 12, 91), long(120)],
      [easy(60)],
      [intervals(3, 12, 91), long(140)],
      [easy(60)],
    ]),
    failsIn: "fail 3",
  },
  {
    when: "the own hard group ride has no steps",
    checkId: "load-ramp",
    good: nextToAHardClubRide([long(120)], [long(125)]),
    faulty: nextToAHardClubRide([long(120)], [easy(120), long(240)]),
    failsIn: "fail 2",
  },
];

describe("a special situation that is not the fault of the plan", () => {
  it.each(SITUATIONS)("is met without breaking a promise: $when", ({ good }) => {
    expect(brokenPromisesOf(good)).toEqual([]);
  });

  it.each(SITUATIONS)("$checkId: $when", ({ checkId, good }) => {
    expect(resultOf(checkId, good)).toMatch(/^(?:pass|not-applicable)$/u);
  });
});

describe("a real fault in a special situation", () => {
  it.each(SITUATIONS)("$checkId: $when", ({ checkId, faulty, failsIn }) => {
    expect(resultOf(checkId, faulty)).toBe(failsIn);
  });
});
