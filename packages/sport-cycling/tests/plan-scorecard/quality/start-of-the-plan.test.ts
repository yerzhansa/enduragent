import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { inWeeks, planned } from "../faults/fault.js";
import { FAULTS } from "../faults/index.js";
import { easyRide, SATURDAY, SUNDAY, THURSDAY, TUESDAY } from "../plans/written-plan.js";
import { daysOff, intervals, resultOf, riders, runCheck, upTo } from "./run-check.js";

const MONDAY_TO_FRIDAY_OFF = daysOff("1999-01-04", "1999-01-08");
const TUESDAY_TO_SATURDAY_OFF = daysOff("1999-01-05", "1999-01-09");
const RECENT_LOAD = "missing: the athlete's weekly load in recent weeks";

const week = (minutes: number) => [
  easyRide(TUESDAY, minutes / 3),
  easyRide(SATURDAY, minutes / 3),
  easyRide(SUNDAY, minutes / 3),
];
const oneRide = (minutes: number) => [easyRide(SUNDAY, minutes)];
const ramp = (weeks: Parameters<typeof riders>[0], athlete: Partial<AthleteCard> = {}): string =>
  resultOf("load-ramp", riders(weeks, athlete));

describe("a second week after days off in the first week", () => {
  const cut = [oneRide(120), week(360)];
  const rules = [TUESDAY_TO_SATURDAY_OFF];

  it("asks for the recent load, whatever the minutes of recent weeks are", () => {
    expect(ramp(cut, { rules })).toBe(RECENT_LOAD);
    expect(ramp(cut, { rules, recentWeeklyMinutes: 360 })).toBe(RECENT_LOAD);
    expect(ramp(cut, { rules, recentWeeklyMinutes: 100 })).toBe(RECENT_LOAD);
  });

  it("asks for the recent load when the days off of one of the weeks before it explain it", () => {
    const shortDaysInWeekTwo = upTo(100, "1999-01-11", "1999-01-17");
    const weeks = [oneRide(120), week(240), week(360)];
    expect(ramp(weeks, { rules: [...rules, shortDaysInWeekTwo] })).toBe(RECENT_LOAD);
    expect(ramp(weeks.slice(1), { rules: [upTo(100, "1999-01-04", "1999-01-10")] })).toBe("fail 2");
  });

  it("is compared with the recent load when the card holds it", () => {
    expect(ramp(cut, { rules, recentWeeklyLoad: 250 })).toBe("pass");
    expect(ramp(cut, { rules, recentWeeklyLoad: 150 })).toBe("fail 2");
    expect(ramp(cut, { rules, recentWeeklyLoad: 150, recentWeeklyMinutes: 360 })).toBe("fail 2");
  });

  it("asks for the recent load when the days off took the hard rides of the first week", () => {
    const withoutTwoRides = inWeeks([1], (each) => ({ ...each, sessions: each.sessions.slice(2) }));
    const cutPlan = planned(withoutTwoRides, { rules: [MONDAY_TO_FRIDAY_OFF] });
    expect(resultOf("load-ramp", cutPlan)).toBe(RECENT_LOAD);
  });

  it("does not pass three hard rides because the days off left only the hard ride of the first week", () => {
    const onlyTheHardRide = [intervals(6, 4, 112)];
    const threeHardRides = [
      intervals(3, 12, 98),
      intervals(6, 4, 112, THURSDAY),
      intervals(3, 12, 98, SATURDAY),
      easyRide(SUNDAY, 130),
    ];
    const athlete = {
      rules: [daysOff("1999-01-06", "1999-01-10")],
      recentWeeklyMinutes: 300,
      weeklyMinutesLimit: 420,
    };
    expect(ramp([onlyTheHardRide, threeHardRides], athlete)).toBe(RECENT_LOAD);
    expect(ramp([onlyTheHardRide, threeHardRides], { ...athlete, recentWeeklyLoad: 215 })).toBe(
      "fail 2",
    );
  });

  it("asks for the recent load when only the steps can tell whether the days off explain it", () => {
    const hard = { ...intervals(4, 12, 95), steps: null };
    const unclear = [oneRide(120), [hard, easyRide(SATURDAY, 60), easyRide(SUNDAY, 60)]];
    expect(ramp(unclear, { rules })).toBe(RECENT_LOAD);
    expect(ramp(unclear, { rules, recentWeeklyMinutes: 300 })).toBe(RECENT_LOAD);
  });

  it("is a jump after time off, because the weeks before the plan were low as well", () => {
    expect(ramp(cut, { rules, weeksOff: 3, recentWeeklyMinutes: 360 })).toBe("fail 2");
    expect(ramp(cut, { rules, recentRiding: "starting-again" })).toBe("fail 2");
    expect(ramp(cut, { rules, weeksOff: 3, recentWeeklyLoad: 250 })).toBe("fail 2");
  });
});

describe("a jump at the start of the plan that a limit does not explain", () => {
  it("fails when the limit takes only 5 minutes and the recent weeks are missing", () => {
    const rules = [upTo(115, "1999-01-04", "1999-01-10")];
    expect(ramp([week(240), week(360)], { rules })).toBe("fail 2");
    expect(ramp([week(330), week(360)], { rules })).toBe("pass");
  });

  it("fails when one of the weeks before it was not cut", () => {
    const rules = [daysOff("1999-01-12", "1999-01-16")];
    expect(ramp([week(200), oneRide(120), week(360)], { rules })).toBe("fail 3");
  });

  it("fails when the minutes stay the same and the rides get far harder", () => {
    const rides = (percent: number) => [
      intervals(5, 12, percent),
      easyRide(SATURDAY, 100),
      easyRide(SUNDAY, 100),
    ];
    const harder = [rides(60), rides(110)];
    expect(ramp(harder, { recentWeeklyMinutes: 300 })).toBe("fail 2");
    expect(ramp(harder)).toBe("fail 2");
  });

  it("fails when two kinds of session in turn lift the load in the same minutes", () => {
    const inTurn = FAULTS.flatMap(({ cases }) => cases).find(({ strength }) =>
      strength.startsWith("two kinds in turn"),
    );
    expect(inTurn && resultOf("load-ramp", inTurn.broken)).toBe("fail 2");
  });

  it("counts the recent weeks only as far back as the check looks", () => {
    const low = [200, 200, 200, 200].map(week);
    expect(ramp([...low.slice(1), week(360)], { recentWeeklyLoad: 250 })).toBe("pass");
    expect(ramp([...low, week(360)], { recentWeeklyLoad: 250 })).toBe("fail 5");
  });

  it("is not excused by recent minutes when nothing cut the weeks before it", () => {
    expect(ramp([week(200), week(360)], { recentWeeklyMinutes: 360 })).toBe("fail 2");
  });
});

describe("the message about a jump at the start of the plan", () => {
  const problemOf = (athlete: Partial<AthleteCard>) => {
    const outcome = runCheck("load-ramp", riders([week(200), week(360)], athlete));
    return outcome.result === "fail" ? outcome.violations[0].problem : outcome.result;
  };

  it("names the week or the recent riding that was the heaviest", () => {
    expect(problemOf({})).toBe(
      "the load rises by too large a share of the load of week 1, the heaviest week before it",
    );
    expect(problemOf({ recentWeeklyLoad: 190 })).toBe(
      "the load rises by too large a share of the athlete's recent weekly load, which is above every week before it",
    );
  });
});
