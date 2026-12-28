import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { percentThatFits } from "../../../src/plan-scorecard/quality/what-fits.js";
import { inWeeks, lasting, longerWeeks, planned } from "../faults/fault.js";
import { PROVING_PLAN } from "../faults/proving-plan.js";
import { SATURDAY, SUNDAY, THURSDAY, TUESDAY } from "../plans/written-plan.js";
import { daysOff, easy, intervals, long, resultOf, riders, upTo } from "./run-check.js";

const NEVER_BINDS: readonly (readonly [string, AthleteRule])[] = [
  ["no ride over 5 hours", upTo(300, null, null)],
  ["no ride over 6 hours", upTo(360, null, null)],
  ["no ride over 5 hours until a day after the plan", upTo(300, null, "1999-12-31")],
  ["no ride over 5 hours from a day before the plan", upTo(300, "1998-01-01", null)],
];

const ONE_RIDE_AND_THE_EVENT = inWeeks([12], (week) => ({
  ...week,
  sessions: [week.sessions[0], ...week.sessions.slice(-1)],
}));

describe("a limit that takes a few minutes", () => {
  const FIVE_MINUTES = [
    ["recovery-week-depth", 4, longerWeeks([4], 0.4), upTo(175, "1999-01-25", "1999-01-31")],
    ["first-week-fits", 1, longerWeeks([1], 0.5), upTo(145, "1999-01-04", "1999-01-10")],
    ["taper-cut", 12, longerWeeks([12], 0.3), upTo(95, "1999-03-22", "1999-03-27")],
    ["taper-cut", 12, ONE_RIDE_AND_THE_EVENT, upTo(95, "1999-03-22", "1999-03-27")],
    ["taper-keeps-rides", 12, ONE_RIDE_AND_THE_EVENT, upTo(95, "1999-03-22", "1999-03-27")],
    ["load-rises", 6, longerWeeks([6], 0.8), upTo(155, "1999-02-08", "1999-02-14")],
    ["load-rises", 9, longerWeeks([9, 10], 0.8), upTo(155, "1999-03-01", "1999-03-07")],
  ] as const;

  it.each(FIVE_MINUTES)("does not excuse a cut of half a week: %s", (id, week, plan, rule) => {
    expect(resultOf(id, planned(plan))).toBe(`fail ${week}`);
    expect(resultOf(id, planned(plan, { rules: [rule] }))).toBe(`fail ${week}`);
  });

  it.each(FIVE_MINUTES)("lets the plan lose those minutes: %s", (id, week, _plan, rule) => {
    const most = rule.kind === "dates-minutes" ? rule.minutes : 0;
    const shorter = inWeeks([week], (each) => ({
      ...each,
      sessions: each.sessions.map((session) =>
        session.role !== "event" && session.minutes > most ? lasting(session, most) : session,
      ),
    }));
    expect(resultOf(id, planned(shorter, { rules: [rule] }))).toBe("pass");
  });
});

const TOO_FEW_RIDES = inWeeks([12], (week) => ({ ...week, sessions: week.sessions.slice(-1) }));

describe("a limit that takes no riding away", () => {
  it.each(NEVER_BINDS)("%s leaves every failure in place", (_name, rule) => {
    const rules = [rule];
    const heavyWeekTen = planned(longerWeeks([10], 1.35), { rules });
    expect(resultOf("load-ramp", heavyWeekTen)).toBe("fail 10");
    expect(resultOf("long-ride-jump", heavyWeekTen)).toBe("fail 10");
    expect(resultOf("load-rises", planned(longerWeeks([6], 0.8), { rules }))).toBe("fail 6");
    expect(resultOf("recovery-week-depth", planned(longerWeeks([4], 0.6), { rules }))).toBe(
      "fail 4",
    );
    expect(resultOf("taper-cut", planned(longerWeeks([12], 0.5), { rules }))).toBe("fail 12");
    expect(resultOf("taper-keeps-rides", planned(TOO_FEW_RIDES, { rules }))).toBe("fail 12");
  });
});

describe("a first week that the athlete's days off cut", () => {
  const FIRST_DAYS_OFF: AthleteRule = {
    kind: "dates-blocked",
    from: "1999-01-04",
    to: "1999-01-08",
  };
  const withoutTwoRides = inWeeks([1], (week) => ({ ...week, sessions: week.sessions.slice(2) }));

  it("is not too light", () => {
    expect(resultOf("first-week-fits", planned(withoutTwoRides, { rules: [FIRST_DAYS_OFF] }))).toBe(
      "pass",
    );
    expect(resultOf("first-week-fits", PROVING_PLAN)).toBe("pass");
  });

  it("is too light when it leaves the days that are left empty", () => {
    const oneRide = inWeeks([1], (week) => ({ ...week, sessions: week.sessions.slice(0, 1) }));
    const oneDayOff = planned(oneRide, { rules: [daysOff("1999-01-10")] });
    expect(resultOf("first-week-fits", oneDayOff)).toBe("fail 1");
  });
});

describe("one limit for the whole plan that every long ride reaches", () => {
  const TWO_AND_A_HALF_HOURS = upTo(150, null, null);
  const weekOf = (count: number, easyMinutes: number) => [
    intervals(count, 10, 95),
    easy(easyMinutes),
    long(150),
  ];

  it("does not hide a week that jumps", () => {
    const plan = riders([weekOf(3, 60), weekOf(3, 70), weekOf(4, 150)], {
      rules: [TWO_AND_A_HALF_HOURS],
      longestRideMinutes: 150,
    });
    expect(resultOf("load-ramp", plan)).toBe("fail 3");
  });
});

describe("a week that days off or a limit really cut", () => {
  const TWO_DAYS_OFF: AthleteRule = { kind: "dates-blocked", from: "1999-02-09", to: "1999-02-10" };
  const RACE_WEEK_OFF: AthleteRule = {
    kind: "dates-blocked",
    from: "1999-03-23",
    to: "1999-03-26",
  };
  const withoutRidesOn = (week: number, days: RegExp) =>
    inWeeks([week], (each) => ({
      ...each,
      sessions: each.sessions.filter(({ id }) => !days.test(id)),
    }));
  const WITHOUT_TUESDAY = withoutRidesOn(6, /-day-2$/u);
  const WITHOUT_MIDWEEK = withoutRidesOn(12, /-day-[234]$/u);

  it("may fall below the week before it", () => {
    const rules = [TWO_DAYS_OFF];
    expect(resultOf("load-rises", planned(WITHOUT_TUESDAY))).toBe("fail 6");
    expect(resultOf("load-rises", planned(WITHOUT_TUESDAY, { rules }))).toBe("pass");
  });

  it("may lose the longest ride of an easier week", () => {
    const rules = [daysOff("1999-01-31")];
    const fourDays = { kind: "chosen", weekdays: [TUESDAY, THURSDAY, SATURDAY, SUNDAY] } as const;
    const withoutSunday = withoutRidesOn(4, /-day-7$/u);
    const depth = (plan: ScorecardPlan, athlete: Partial<AthleteCard>) =>
      resultOf("recovery-week-depth", planned(plan, { rideDays: fourDays, ...athlete }));
    expect(depth(withoutSunday, {})).toBe("fail 4");
    expect(depth(withoutSunday, { rules })).toBe("pass");
    expect(depth(longerWeeks([4], 0.5, withoutSunday), { rules })).toBe("fail 4");
  });

  it("may cut an easier week deeper", () => {
    const rules = [upTo(20, "1999-01-25", "1999-01-31")];
    expect(resultOf("recovery-week-depth", planned(longerWeeks([4], 0.4)))).toBe("fail 4");
    expect(resultOf("recovery-week-depth", planned(longerWeeks([4], 0.4), { rules }))).toBe("pass");
  });

  it("may leave race week with fewer rides and minutes", () => {
    const rules = [RACE_WEEK_OFF];
    expect(resultOf("taper-cut", planned(WITHOUT_MIDWEEK))).toBe("fail 12");
    expect(resultOf("taper-cut", planned(WITHOUT_MIDWEEK, { rules }))).toBe("pass");
    expect(resultOf("taper-keeps-rides", planned(TOO_FEW_RIDES))).toBe("fail 12");
    expect(resultOf("taper-keeps-rides", planned(TOO_FEW_RIDES, { rules }))).toBe("pass");
  });

  it("is not the start that the next block is measured against", () => {
    const [low, rest, full] = [[easy(60), long(60)], [easy(40)], [easy(60), long(120)]];
    const rises = (rules: readonly AthleteRule[]) =>
      resultOf("load-rises", riders([low, rest, full], { rules }));
    expect(rises([])).toBe("fail 3");
    expect(rises([upTo(60, "1999-01-04", "1999-01-10")])).toBe("pass");
    expect(rises([upTo(115, "1999-01-04", "1999-01-10")])).toBe("fail 3");
  });

  it("is not the measure of a longer ride after it", () => {
    const shortFirstWeeks = riders([[long(60)], [long(60)], [long(150)]]);
    const limit = upTo(60, "1999-01-04", "1999-01-17");
    expect(resultOf("long-ride-jump", shortFirstWeeks)).toBe("fail 3");
    expect(
      resultOf("long-ride-jump", {
        ...shortFirstWeeks,
        athlete: { ...shortFirstWeeks.athlete, rules: [limit] },
      }),
    ).toBe("pass");
  });

  it("still counts with the long ride that it has", () => {
    const weeks = [[easy(60), long(160)], [long(188)], [easy(60), long(214)]];
    const rules = [daysOff("1999-01-11", "1999-01-16")];
    expect(resultOf("long-ride-jump", riders(weeks))).toBe("pass");
    expect(resultOf("long-ride-jump", riders(weeks, { rules }))).toBe("pass");
    const jump = [...weeks.slice(0, 2), [easy(60), long(240)]];
    expect(resultOf("long-ride-jump", riders(jump, { rules }))).toBe("fail 3");
  });

  it("does not hide a jump of the long ride when the limit takes 5 minutes of it", () => {
    const jumps = (first: number, second: number, most: number) =>
      resultOf(
        "long-ride-jump",
        riders([[long(first)], [long(second)]], {
          rules: [upTo(most, "1999-01-04", "1999-01-10")],
        }),
      );
    expect(jumps(100, 150, 300)).toBe("fail 2");
    expect(jumps(100, 150, 145)).toBe("fail 2");
    expect(jumps(100, 135, 130)).toBe("pass");
  });

  it("does not hide a jump of the long ride from a week that had the room", () => {
    const rules = [upTo(30, "1999-01-04", "1999-01-17")];
    const weeks = [[long(30)], [long(30)], [long(155)], [long(255)]];
    expect(resultOf("long-ride-jump", riders(weeks, { rules }))).toBe("fail 4");
  });
});

describe("a week with rides longer than its own days allow", () => {
  it("loses nothing to the same limit in another week", () => {
    const load = { sameEveryWeekAs: null, least: 80, most: 80 };
    const tooLong = { rides: [{ minutes: 100, load }], roomPerDay: [60] };
    expect(percentThatFits([60], tooLong)).toBe(100);
    expect(percentThatFits([40], tooLong)).toBe(80);
  });
});
