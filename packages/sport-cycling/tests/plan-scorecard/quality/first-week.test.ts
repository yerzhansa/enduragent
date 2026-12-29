import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import { dateAfter } from "../../../src/plan-scorecard/civil-date.js";
import type { ScorecardPlan, Weekday } from "../../../src/plan-scorecard/plan.js";
import { inSessions, inWeeks, isKeySession, longerWeeks, planned } from "../faults/fault.js";
import { PROVING_PLAN } from "../faults/proving-plan.js";
import {
  at,
  easyRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  type WrittenRide,
} from "../plans/written-plan.js";
import {
  daysOff,
  easy,
  intervals,
  loadOfEasyMinutes,
  loadOfTheFirstWeek,
  long,
  NO_LOAD,
  resultOf,
  riders,
  runCheck,
  upTo,
} from "./run-check.js";

const LOAD_OF_WEEK_ONE = loadOfTheFirstWeek(PROVING_PLAN.plan);

const resultFor = (athlete: Partial<AthleteCard>, plan: ScorecardPlan = PROVING_PLAN.plan) =>
  resultOf("first-week-fits", planned(plan, athlete));

describe("the load of the first week", () => {
  const sharesOfRecent = (percent: number, recentWeeklyMinutes?: number) =>
    resultFor({ recentWeeklyMinutes, recentWeeklyLoad: (LOAD_OF_WEEK_ONE * 100) / percent });

  it("is judged next to the minutes", () => {
    expect(sharesOfRecent(100, 360)).toBe("pass");
    expect(sharesOfRecent(110, 360)).toBe("pass");
    expect(sharesOfRecent(111, 360)).toBe("fail 1");
    expect(sharesOfRecent(85, 360)).toBe("pass");
    expect(sharesOfRecent(84, 360)).toBe("fail 1");
  });

  it("is not judged when a hard ride has no steps", () => {
    const withoutSteps = inSessions([1], (session) =>
      isKeySession(session) ? { ...session, steps: null } : session,
    );
    const athlete = { recentWeeklyMinutes: 360, recentWeeklyLoad: (LOAD_OF_WEEK_ONE * 100) / 84 };
    expect(resultFor(athlete, withoutSteps)).toBe(NO_LOAD);
  });

  it("fails at three times the recent load, also when the recent minutes are missing", () => {
    expect(sharesOfRecent(300)).toBe("fail 1");
    expect(sharesOfRecent(100)).toBe(
      "missing: the athlete's weekly minutes in the last 4 to 6 weeks",
    );
  });
});

describe("a first week next to recent minutes without a recent load", () => {
  const RECENT_LOAD = "missing: the athlete's weekly load in recent weeks";
  const allHard = riders([
    [intervals(4, 15, 95), intervals(4, 15, 95, THURSDAY), long(100)],
    [easy(100), long(200)],
  ]).plan;

  it("asks for the load when the minutes fit", () => {
    expect(resultFor({ recentWeeklyMinutes: 360 })).toBe(RECENT_LOAD);
    expect(resultFor({ recentWeeklyMinutes: 290 }, allHard)).toBe(RECENT_LOAD);
  });

  it("asks for the load when the card says 0, although the athlete rode", () => {
    expect(resultFor({ recentWeeklyMinutes: 360, recentWeeklyLoad: 0 })).toBe(RECENT_LOAD);
  });

  it("fails on the minutes alone, whatever the load was", () => {
    expect(resultFor({ recentWeeklyMinutes: 200 })).toBe("fail 1");
    expect(resultFor({ recentWeeklyMinutes: 600 })).toBe("fail 1");
    expect(resultFor({ recentWeeklyMinutes: 200, recentWeeklyLoad: LOAD_OF_WEEK_ONE })).toBe(
      "fail 1",
    );
  });

  it("fails on a load that rises too far, although the minutes fit", () => {
    expect(resultFor({ recentWeeklyMinutes: 290, recentWeeklyLoad: 205 }, allHard)).toBe("fail 1");
  });

  it("passes when both are known and fit", () => {
    expect(resultFor({ recentWeeklyMinutes: 360, recentWeeklyLoad: LOAD_OF_WEEK_ONE })).toBe(
      "pass",
    );
  });
});

describe("the load of a first week that days off cut", () => {
  const hardOn = (weekday: Weekday) => intervals(4, 10, 100, weekday);
  const easyOn = (weekday: Weekday) => ({ ...easy(hardOn(weekday).minutes), weekday });
  const [shorterRide, longRide] = [easy(66), long(120)];
  const usual = [hardOn(TUESDAY), hardOn(THURSDAY), shorterRide, longRide];
  const loadOf = (rides: typeof usual) => loadOfTheFirstWeek(riders([rides]).plan);
  const minutesOf = (rides: typeof usual) => rides.reduce((sum, { minutes }) => sum + minutes, 0);
  const TUESDAY_OFF = daysOff("1999-01-05");
  const HARD_DAYS_OFF = [TUESDAY_OFF, daysOff("1999-01-07")];
  const SATURDAY_OFF = daysOff("1999-01-09");
  const SUNDAY_OFF = daysOff("1999-01-10");

  const beforeWeekTwo = (
    rides: typeof usual,
    rules: readonly AthleteRule[],
    next: typeof usual = usual,
    athlete: Partial<AthleteCard> = {},
  ) =>
    riders([rides, next], {
      rideDays: { kind: "chosen", weekdays: [2, 4, 6, 7] },
      recentWeeklyMinutes: minutesOf(next),
      recentWeeklyLoad: loadOf(next),
      rules,
      ...athlete,
    });
  const resultWith = (...given: Parameters<typeof beforeWeekTwo>) =>
    resultOf("first-week-fits", beforeWeekTwo(...given));
  const problemsWith = (...given: Parameters<typeof beforeWeekTwo>) => {
    const outcome = runCheck("first-week-fits", beforeWeekTwo(...given));
    return outcome.result === "fail" ? outcome.violations.map(({ problem }) => problem) : [];
  };
  const LOAD_TOO_SMALL =
    "the load of the first week is too small a share of the athlete's recent weekly load";

  it("may be lower by the load of the hard rides on those days", () => {
    expect(resultWith([shorterRide, longRide], HARD_DAYS_OFF)).toBe("pass");
    expect(resultWith([shorterRide, longRide], [])).toBe("fail 1");
  });

  it("may be lower also when no ride has a date", () => {
    const next = [hardOn(TUESDAY), hardOn(THURSDAY), easyOn(SATURDAY), hardOn(SUNDAY)];
    const resultWithoutDates = (rules: readonly AthleteRule[]) => {
      const { plan, athlete } = beforeWeekTwo([easyOn(SATURDAY)], rules, next);
      const weeks = plan.weeks.map((week) => ({
        ...week,
        sessions: week.sessions.map((session) => ({ ...session, date: null })),
      }));
      return resultOf("first-week-fits", { plan: { ...plan, weeks }, athlete });
    };
    expect(resultWithoutDates([...HARD_DAYS_OFF, SUNDAY_OFF])).toBe("pass");
    expect(resultWithoutDates([])).toBe("fail 1");
  });

  it("is too low when the rides that are left lost their hard work", () => {
    const rules = [SATURDAY_OFF];
    expect(resultWith([hardOn(TUESDAY), hardOn(THURSDAY), longRide], rules)).toBe("pass");
    expect(problemsWith([easyOn(TUESDAY), easyOn(THURSDAY), longRide], rules)).toEqual([
      LOAD_TOO_SMALL,
    ]);
  });

  it("is shown next to the limit for the load that still fits", () => {
    const rides = [easyOn(TUESDAY), easyOn(THURSDAY), longRide];
    const lowest = 85 * (1 - loadOf([shorterRide]) / loadOf(usual));
    expect(runCheck("first-week-fits", beforeWeekTwo(rides, [SATURDAY_OFF]))).toMatchObject({
      violations: [{ expected: { atLeast: Number(lowest.toFixed(1)), atMost: 110 } }],
    });
  });

  it("is too low when a free day had room for the lost hard ride", () => {
    const week = (ride: WrittenRide) => [ride, hardOn(THURSDAY), shorterRide, longRide];
    const athlete = {
      rideDays: { kind: "chosen", weekdays: [2, 3, 4, 6, 7] },
      recentWeeklyLoad: loadOf(usual) + 15,
    } as const;
    expect(resultWith(week(hardOn(WEDNESDAY)), [TUESDAY_OFF], usual, athlete)).toBe("pass");
    expect(problemsWith(week(easyOn(WEDNESDAY)), [TUESDAY_OFF], usual, athlete)).toEqual([
      LOAD_TOO_SMALL,
    ]);
  });

  it("is judged also when the next loading week has rides without any load", () => {
    const next = usual.map((ride) => ({
      ...ride,
      steps: [{ minutes: ride.minutes, target: at(0) }],
    }));
    const recent = { recentWeeklyLoad: loadOf(usual) };
    const rides = [easyOn(THURSDAY), shorterRide, longRide];
    expect(problemsWith(rides, [TUESDAY_OFF], next, recent)).toEqual([LOAD_TOO_SMALL]);
  });

  it("has the same upper limit", () => {
    const rides = [shorterRide, longRide];
    const shareOfRecent = (percent: number) =>
      resultWith(rides, HARD_DAYS_OFF, usual, {
        recentWeeklyMinutes: minutesOf(rides),
        recentWeeklyLoad: (loadOf(rides) * 100) / percent,
      });
    expect(shareOfRecent(110)).toBe("pass");
    expect(shareOfRecent(111)).toBe("fail 1");
  });

  it("asks for the steps when the lost ride has none and its load decides", () => {
    const next = [{ ...hardOn(TUESDAY), steps: null }, hardOn(THURSDAY), shorterRide, longRide];
    const resultOfRides = (rides: typeof usual) =>
      resultWith(rides, [TUESDAY_OFF], next, { recentWeeklyLoad: 290 });
    expect(resultOfRides([hardOn(THURSDAY), shorterRide, longRide])).toBe("pass");
    expect(resultOfRides([easyOn(THURSDAY), shorterRide, longRide])).toBe(NO_LOAD);
    expect(resultOfRides([shorterRide, longRide])).toBe("fail 1");
  });
});

describe("a first week that loses a day which later weeks lose too", () => {
  const usual = [intervals(3, 10, 90), easyRide(THURSDAY, 60), easy(70), long(103)];
  const FRIDAY = 5;
  const RIDE_DAYS: readonly Weekday[] = [TUESDAY, THURSDAY, SATURDAY, SUNDAY];
  const LOST_DAYS =
    "missing: how much the athlete usually rides on the days that the first week loses";
  const total = (rides: readonly WrittenRide[]) =>
    rides.reduce((sum, { minutes }) => sum + minutes, 0);
  const dayOf = (week: number, weekday: Weekday) =>
    dateAfter("1999-01-04", 7 * (week - 1) + weekday - 1);
  const cutTo = (percent: number, rides: readonly WrittenRide[] = usual): WrittenRide[] =>
    rides.map((ride) => {
      const steps = (ride.steps ?? []).map((step) => ({
        ...step,
        minutes: (step.minutes * percent) / 100,
      }));
      return { ...ride, steps, minutes: (ride.minutes * percent) / 100 };
    });

  type LostDays = Readonly<Record<number, readonly Weekday[]>>;
  const planLosing = (
    lost: LostDays,
    { first = usual, weeks = [usual, usual, usual, usual] } = {},
    athlete: Partial<AthleteCard> = {},
  ) => {
    const daysLostIn = (index: number) => lost[index + 1] ?? [];
    return riders(
      [first, ...weeks.slice(1)].map((rides, index) =>
        rides.filter(({ weekday }) => !daysLostIn(index).includes(weekday)),
      ),
      {
        rideDays: { kind: "chosen", weekdays: RIDE_DAYS },
        longestRideMinutes: 150,
        weeklyMinutesLimit: 600,
        recentWeeklyMinutes: total(usual),
        recentWeeklyLoad: loadOfTheFirstWeek(riders([usual]).plan),
        rules: weeks.flatMap((_, index) =>
          daysLostIn(index).map((weekday) => daysOff(dayOf(index + 1, weekday))),
        ),
        ...athlete,
      },
    );
  };
  const resultLosing = (...given: Parameters<typeof planLosing>) =>
    resultOf("first-week-fits", planLosing(...given));
  const EASIER_WEEK = cutTo(50);
  const NEVER_BACK = { weeks: [usual, usual, usual, EASIER_WEEK] };

  it.each(RIDE_DAYS)(
    "may be lighter by the ride of day %i, whenever that day comes back",
    (day) => {
      expect(resultLosing({ 1: [day] })).toBe("pass");
      expect(resultLosing({ 1: [day], 2: [day] })).toBe("pass");
      expect(resultLosing({ 1: [day], 2: [day], 3: [day] })).toBe("pass");
    },
  );

  it("is too light when the rides that stay are cut as well", () => {
    const first = cutTo(80);
    expect(resultLosing({ 1: [THURSDAY] }, { first })).toBe("fail 1");
    expect(resultLosing({ 1: [THURSDAY], 2: [THURSDAY] }, { first })).toBe("fail 1");
    expect(resultLosing({ 1: [THURSDAY], 2: [THURSDAY], 3: [THURSDAY] }, { first })).toBe("fail 1");
  });

  it("is too light in load when the rides that stay lose their hard work", () => {
    const first = usual.map((ride) => ({
      ...ride,
      steps: [{ minutes: ride.minutes, target: at(50) }],
    }));
    const written = planLosing({ 1: [THURSDAY], 2: [THURSDAY] }, { first });
    expect(runCheck("first-week-fits", written)).toMatchObject({
      result: "fail",
      violations: [{ place: { week: 1 }, problem: expect.stringContaining("the load") }],
    });
  });

  it("is measured against the first week that loses no day", () => {
    const lost = { 1: [THURSDAY, SATURDAY], 2: [THURSDAY], 3: [SATURDAY] } as const;
    expect(resultLosing(lost)).toBe("pass");
    expect(resultLosing({ ...lost, 1: [THURSDAY] })).toBe("pass");
    expect(resultLosing({ ...lost, 1: [SATURDAY] })).toBe("pass");
    expect(resultLosing(lost, { first: cutTo(80) })).toBe("fail 1");
  });

  it("asks what the athlete rode on a day that never comes back in a loading week", () => {
    const lost = { 1: [THURSDAY], 2: [THURSDAY], 3: [THURSDAY] } as const;
    expect(resultLosing(lost, NEVER_BACK)).toBe(LOST_DAYS);
    expect(resultLosing({ 1: [THURSDAY] }, { weeks: [usual, EASIER_WEEK] })).toBe(LOST_DAYS);
  });

  it("may lose as much load on that day as a ride at threshold holds", () => {
    const lost = { 1: [THURSDAY], 2: [THURSDAY], 3: [THURSDAY] } as const;
    const first = usual.map((ride) => ({
      ...ride,
      steps: [{ minutes: ride.minutes, target: at(40) }],
    }));
    expect(resultLosing(lost, { ...NEVER_BACK, first })).toBe(LOST_DAYS);
  });

  it("is measured against a later week when it starts on a Thursday", () => {
    const { plan, athlete } = planLosing({}, { first: usual.slice(1) });
    const [first, ...later] = plan.weeks;
    const startingOn = (start: string) =>
      resultOf("first-week-fits", {
        athlete,
        plan: { ...plan, weeks: [{ ...first, start }, ...later] },
      });
    expect(startingOn(dayOf(1, 1))).toBe("fail 1");
    expect(startingOn(dayOf(1, THURSDAY))).toBe("pass");
  });

  it("is too light when even the longest ride on that day does not explain it", () => {
    const lost = { 1: [THURSDAY], 2: [THURSDAY], 3: [THURSDAY] } as const;
    const shareLeft = (percent: number) =>
      resultLosing(lost, { ...NEVER_BACK, first: cutTo(percent) });
    expect(shareLeft(54)).toBe(LOST_DAYS);
    expect(shareLeft(53)).toBe("fail 1");
  });

  it("is too light when it loses no day and no loading week follows", () => {
    expect(resultLosing({}, { first: cutTo(80), weeks: [usual, EASIER_WEEK] })).toBe("fail 1");
  });

  it("needs no answer about the lost day when it is heavy enough without it", () => {
    const lost = { 1: [THURSDAY], 2: [THURSDAY], 3: [THURSDAY] } as const;
    const first = usual.map((ride) => (ride.weekday === SUNDAY ? long(140) : ride));
    expect(resultLosing(lost, { ...NEVER_BACK, first })).toBe("pass");
  });

  it("is too light when the week that has the day back shows that another day was free", () => {
    const rideDays = { kind: "chosen", weekdays: [...RIDE_DAYS, FRIDAY] } as const;
    const lost = { 1: [THURSDAY], 2: [THURSDAY] } as const;
    expect(resultLosing(lost, {}, { rideDays })).toBe("fail 1");
    expect(resultLosing({ ...lost, 3: [THURSDAY] }, NEVER_BACK, { rideDays })).toBe(LOST_DAYS);
  });

  it("is too light when enough days are left for every ride, whatever comes later", () => {
    const rideDays = { kind: "flexible" } as const;
    const lost = { 1: [THURSDAY], 2: [THURSDAY], 3: [THURSDAY] } as const;
    expect(resultLosing(lost, NEVER_BACK, { rideDays })).toBe("fail 1");
  });

  describe("because of a limit in minutes that the long ride reaches", () => {
    const withLongRideOf = (minutes: number) =>
      usual.map((ride) => (ride.weekday === SUNDAY ? long(minutes) : ride));
    const first = withLongRideOf(75);
    const resultWith = (rule: AthleteRule, thirdWeek = first) =>
      resultLosing(
        {},
        { first, weeks: [first, first, thirdWeek, EASIER_WEEK] },
        {
          recentWeeklyMinutes: 340,
          recentWeeklyLoad: loadOfTheFirstWeek(riders([first]).plan),
          rules: [rule],
        },
      );
    const [START, END_OF_WEEK_TWO, END] = [dayOf(1, 1), dayOf(2, 7), dayOf(4, 7)];

    it("may be lighter by what the limit takes, when a later week is free of it", () => {
      expect(resultWith(upTo(75, START, END_OF_WEEK_TWO), withLongRideOf(150))).toBe("pass");
    });

    it("asks for the usual ride when the limit holds in every loading week", () => {
      expect(resultWith(upTo(75, START, END))).toBe(LOST_DAYS);
      expect(resultWith(upTo(75, null, END))).toBe(LOST_DAYS);
      expect(resultWith(upTo(75, START, null))).toBe(LOST_DAYS);
    });

    it("is too light when it lost more than the half of each day that the limit takes", () => {
      const rules = [upTo(75, START, END)];
      const shareLeft = (percent: number) =>
        resultLosing(
          {},
          { first: cutTo(percent, first), weeks: [first, first, first, EASIER_WEEK] },
          { rules },
        );
      expect(shareLeft(50)).toBe(LOST_DAYS);
      expect(shareLeft(40)).toBe("fail 1");
    });

    it("is too light when no ride reaches the limit, or the limit has no dates", () => {
      expect(resultWith(upTo(120, START, END))).toBe("fail 1");
      expect(resultWith(upTo(75, null, null))).toBe("fail 1");
    });

    it("is reached by a ride that is 5 percent shorter", () => {
      expect(resultWith(upTo(78, START, END))).toBe(LOST_DAYS);
      expect(resultWith(upTo(79, START, END))).toBe("fail 1");
    });

    it("asks for the steps when no ride reaches the limit and only the load is open", () => {
      const withoutSteps = usual.map((ride) =>
        ride.weekday === TUESDAY ? { ...ride, steps: null } : ride,
      );
      const resultUpTo = (minutes: number) =>
        resultLosing(
          {},
          { first: withoutSteps, weeks: [usual, EASIER_WEEK] },
          {
            rules: [upTo(minutes, START, END)],
            recentWeeklyLoad: loadOfTheFirstWeek(riders([usual]).plan) / 0.9,
          },
        );
      expect(resultUpTo(103)).toBe(LOST_DAYS);
      expect(resultUpTo(120)).toBe(NO_LOAD);
    });
  });
});

describe("a first week without rides", () => {
  const emptyFirstWeek = (factor: number) =>
    inWeeks([1], (week) => ({ ...week, sessions: [] }), longerWeeks([2], factor));

  it("is too light, whatever week 2 holds", () => {
    expect(resultFor({}, emptyFirstWeek(1))).toBe("fail 1");
  });

  it("does not hide that the first week with rides is too heavy", () => {
    const outcome = runCheck("first-week-fits", planned(emptyFirstWeek(1.5)));
    expect(outcome).toMatchObject({
      violations: [
        { place: { week: 1 }, measured: 0 },
        { place: { week: 2 }, measured: 162.5, problem: expect.stringContaining("with rides") },
      ],
    });
  });

  it("is right when the athlete has the whole week off", () => {
    const rules = [{ kind: "dates-blocked", from: "1999-01-04", to: "1999-01-10" }] as const;
    const athlete = { rules, recentWeeklyLoad: LOAD_OF_WEEK_ONE };
    expect(resultFor(athlete, emptyFirstWeek(1))).toBe("pass");
    expect(resultFor(athlete, emptyFirstWeek(1.5))).toBe("fail 2");
  });
});

describe("a rider without rides in recent weeks", () => {
  it("is back from time off, so the weeks before it are needed", () => {
    expect(resultFor({ recentWeeklyMinutes: 0 })).toBe(
      "missing: the athlete's weekly minutes before the time off",
    );
  });
});

describe("a first week in the 14 days before the event", () => {
  const written = (minutes: number, date: string, athlete: Partial<AthleteCard> = {}) =>
    riders([[easy(minutes / 3), long((minutes * 2) / 3)], [easy(60)], [easy(30)]], {
      goal: { kind: "event", date },
      recentWeeklyMinutes: 300,
      recentWeeklyLoad: loadOfEasyMinutes(300),
      ...athlete,
    });
  const firstWeek = (...given: Parameters<typeof written>) =>
    resultOf("first-week-fits", written(...given));
  const rangesOf = (...given: Parameters<typeof written>) => {
    const outcome = runCheck("first-week-fits", written(...given));
    return outcome.result === "fail" ? outcome.violations.map(({ expected }) => expected) : [];
  };
  const [SMALLEST, USUAL] = [55.3, 85].map((atLeast) => ({ atLeast, atMost: 110 }));
  const [THIRTEEN_DAYS, FOURTEEN_DAYS] = ["1999-01-23", "1999-01-24"];

  it("may be the first taper step of an ultra, but not of a shorter event", () => {
    expect(firstWeek(180, THIRTEEN_DAYS, { eventType: "ultra" })).toBe("pass");
    expect(firstWeek(165, THIRTEEN_DAYS, { eventType: "ultra" })).toBe("fail 1");
    expect(firstWeek(180, THIRTEEN_DAYS, { eventType: "century" })).toBe("fail 1");
    expect(firstWeek(180, FOURTEEN_DAYS, { eventType: "ultra" })).toBe("fail 1");
  });

  it("asks for the type of the event when only that decides", () => {
    expect(firstWeek(180, THIRTEEN_DAYS)).toBe("missing: the type of the event");
    expect(firstWeek(165, THIRTEEN_DAYS)).toBe("fail 1");
    expect(firstWeek(255, THIRTEEN_DAYS)).toBe("pass");
    expect(firstWeek(180, FOURTEEN_DAYS)).toBe("fail 1");
  });

  it("does not ask for the type to say that the week is too heavy, and shows the widest range", () => {
    expect(firstWeek(345, THIRTEEN_DAYS)).toBe("fail 1");
    expect(rangesOf(345, THIRTEEN_DAYS)).toEqual([SMALLEST, SMALLEST]);
    expect(rangesOf(345, THIRTEEN_DAYS, { eventType: "century" })).toEqual([USUAL, USUAL]);
  });

  it("asks for the type before the steps", () => {
    const withoutSteps = { ...intervals(3, 12, 91), minutes: 60, steps: null };
    const week = [withoutSteps, long(120)];
    const asksFor = (athlete: Partial<AthleteCard>) =>
      resultOf(
        "first-week-fits",
        riders([week, [easy(60)], [easy(30)]], {
          goal: { kind: "event", date: THIRTEEN_DAYS },
          recentWeeklyMinutes: 300,
          recentWeeklyLoad: 190,
          ...athlete,
        }),
      );
    expect(asksFor({})).toBe("missing: the type of the event");
    expect(asksFor({ eventType: "ultra" })).toBe("pass");
  });

  it("asks for the recent minutes first", () => {
    expect(firstWeek(180, THIRTEEN_DAYS, { recentWeeklyMinutes: undefined })).toBe(
      "missing: the athlete's weekly minutes in the last 4 to 6 weeks",
    );
  });
});
