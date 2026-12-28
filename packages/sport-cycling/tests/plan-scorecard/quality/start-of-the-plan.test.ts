import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { inWeeks, planned } from "../faults/fault.js";
import { FAULTS } from "../faults/index.js";
import {
  at,
  easyRide,
  effort,
  SATURDAY,
  SUNDAY,
  TUESDAY,
  type WrittenRide,
} from "../plans/written-plan.js";
import {
  daysOff,
  groupRide,
  groupRideRule,
  intervals,
  NO_LOAD,
  resultOf,
  riders,
  runCheck,
  upTo,
} from "./run-check.js";

const MONDAY_TO_FRIDAY_OFF = daysOff("1999-01-04", "1999-01-08");
const TUESDAY_TO_SATURDAY_OFF = daysOff("1999-01-05", "1999-01-09");
const RECENT_RIDING = "missing: the athlete's weekly load in recent weeks";

const week = (minutes: number) => [
  easyRide(TUESDAY, minutes / 3),
  easyRide(SATURDAY, minutes / 3),
  easyRide(SUNDAY, minutes / 3),
];
const oneRide = (minutes: number) => [easyRide(SUNDAY, minutes)];
const steady = (minutes: number, percent: number): readonly WrittenRide[] => [
  { ...easyRide(SUNDAY, minutes), steps: [effort(minutes, at(percent))] },
];

const ramp = (weeks: Parameters<typeof riders>[0], athlete: Partial<AthleteCard> = {}): string =>
  resultOf("load-ramp", riders(weeks, athlete));

describe("a second week after days off in the first week", () => {
  const cut = [oneRide(120), week(360)];
  const rules = [TUESDAY_TO_SATURDAY_OFF];

  it("is no jump when the athlete rode as much in recent weeks", () => {
    expect(ramp(cut, { rules, recentWeeklyMinutes: 360 })).toBe("pass");
  });

  it("asks for the recent load when the days off took the hard rides of the first week", () => {
    const withoutTwoRides = inWeeks([1], (each) => ({ ...each, sessions: each.sessions.slice(2) }));
    const cutPlan = planned(withoutTwoRides, { rules: [MONDAY_TO_FRIDAY_OFF] });
    expect(resultOf("load-ramp", cutPlan)).toBe(RECENT_RIDING);
  });

  it("is a jump when it is far above recent weeks too", () => {
    expect(ramp(cut, { rules, recentWeeklyMinutes: 300 })).toBe("fail 2");
    expect(ramp(cut, { rules, recentWeeklyLoad: 150 })).toBe("fail 2");
  });

  it("is compared with the recent load when the card holds it, not with the minutes", () => {
    expect(ramp(cut, { rules, recentWeeklyLoad: 250 })).toBe("pass");
    expect(ramp(cut, { rules, recentWeeklyLoad: 150, recentWeeklyMinutes: 360 })).toBe("fail 2");
  });

  it("is judged by the minutes of recent weeks when the card holds no load", () => {
    expect(ramp([oneRide(120), week(291)], { rules, recentWeeklyMinutes: 300 })).toBe("pass");
    expect(ramp([oneRide(120), week(399)], { rules, recentWeeklyMinutes: 300 })).toBe("fail 2");
  });

  describe("with the minutes of recent weeks", () => {
    const usual = { rules, recentWeeklyMinutes: 300 };
    const rides = (key: WrittenRide) => {
      const rest = (290 - key.minutes) / 2;
      return [key, easyRide(SATURDAY, rest), easyRide(SUNDAY, rest)];
    };
    const withoutSteps = (ride: WrittenRide) => ({ ...ride, steps: null });

    it("is no jump when its rides are as hard as those of the first week", () => {
      expect(ramp([oneRide(120), week(290)], usual)).toBe("pass");
      expect(ramp([oneRide(120), rides(intervals(2, 8, 88))], usual)).toBe("pass");
    });

    it("asks for the recent load when its rides are much harder", () => {
      const harder = rides(intervals(5, 12, 105));
      expect(ramp([oneRide(120), harder], usual)).toBe(RECENT_RIDING);
      expect(ramp([oneRide(120), harder], { ...usual, recentWeeklyLoad: 260 })).toBe("pass");
    });

    it("is still a jump when the rides are harder and the minutes above the limit", () => {
      const harder = rides(intervals(5, 12, 105));
      expect(ramp([oneRide(120), harder], { rules, recentWeeklyMinutes: 240 })).toBe("fail 2");
    });

    it("does not pass when a ride without steps can make the rides much harder", () => {
      const key = intervals(2, 4, 88);
      const cutByTheDaysOff = [easyRide(SATURDAY, 250 - key.minutes), easyRide(SUNDAY, 40)];
      expect(ramp([oneRide(120), [key, ...cutByTheDaysOff]], usual)).toBe("pass");
      expect(ramp([oneRide(120), [withoutSteps(key), ...cutByTheDaysOff]], usual)).toBe(
        RECENT_RIDING,
      );
    });

    it("does not pass when it cannot tell how hard the own group ride of both weeks is", () => {
      const athlete = { ...usual, rules: [...rules, groupRideRule(SUNDAY, 120)] };
      const withClub = (club: WrittenRide) => {
        const second = [intervals(2, 4, 88), easyRide(SATURDAY, 130), club];
        return ramp([[club], second], athlete);
      };
      expect(withClub(groupRide(SUNDAY, 120))).toBe("pass");
      expect(withClub(withoutSteps(groupRide(SUNDAY, 120)))).toBe(RECENT_RIDING);
    });

    it("is compared with the heaviest week before it, not with the hardest", () => {
      const twoWeeksCut = [TUESDAY_TO_SATURDAY_OFF, daysOff("1999-01-12", "1999-01-16")];
      const hardest = [intervals(2, 12, 105, SUNDAY)];
      const third = rides(intervals(5, 10, 95));
      const athlete = { ...usual, rules: twoWeeksCut };
      expect(ramp([hardest, oneRide(115), third], athlete)).toBe(RECENT_RIDING);
      expect(ramp([hardest, oneRide(95), third], athlete)).toBe("pass");
      const [longer, shorter] = [steady(100, 60), steady(64, 75)];
      expect(ramp([longer, shorter, third], athlete)).toBe(RECENT_RIDING);
      expect(ramp([shorter, longer, third], athlete)).toBe(RECENT_RIDING);
    });
  });

  it("asks for the steps when they decide whether the days off explain it", () => {
    const hard = { ...intervals(4, 12, 95), steps: null };
    const unclear = [oneRide(120), [hard, easyRide(SATURDAY, 60), easyRide(SUNDAY, 60)]];
    expect(ramp(unclear, { rules, recentWeeklyMinutes: 300 })).toBe(NO_LOAD);
  });

  it("asks for the recent weeks when they are missing and the days off can explain it", () => {
    expect(ramp(cut, { rules })).toBe(RECENT_RIDING);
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
