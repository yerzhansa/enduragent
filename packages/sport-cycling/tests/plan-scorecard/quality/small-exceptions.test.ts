import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { hardRidePlacesIn } from "../../../src/plan-scorecard/quality/hard-ride-places.js";
import { loadsInTheRoom } from "../../../src/plan-scorecard/quality/what-fits.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { inSessions, inWeeks } from "../faults/fault.js";
import {
  easyRide,
  eventRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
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
  long,
  NO_LOAD,
  resultOf,
  riders,
  runCheck,
  upTo,
} from "./run-check.js";

const century = (date: string): Partial<AthleteCard> => ({
  goal: { kind: "event", date },
  eventType: "century",
});

const withoutSteps = (minutes: number): WrittenRide => ({
  ...intervals(3, 12, 91),
  minutes,
  steps: null,
});

const statedHard = ({ plan, athlete }: WrittenPlan): WrittenPlan => ({
  plan: inSessions([2], (session) => ({ ...session, statedEffort: "hard" }), plan),
  athlete,
});

const firstViolationOf = (id: string, written: WrittenPlan) => {
  const outcome = runCheck(id, written);
  return outcome.result === "fail" ? outcome.violations[0] : null;
};

describe("a hard ride without steps", () => {
  it("is no easier than an endurance ride", () => {
    const secondWeek = (minutes: number) =>
      resultOf("load-ramp", statedHard(riders([[easy(100)], [withoutSteps(minutes)]])));
    expect(secondWeek(130)).toBe("fail 2");
    expect(secondWeek(105)).toBe(NO_LOAD);
  });
});

describe("the days up to an event on a Wednesday", () => {
  const usual = [easyRide(TUESDAY, 100), easy(100), long(100)];
  const cutTo = (minutes: number) => {
    const weekBefore = [easyRide(TUESDAY, 220), easy(minutes / 2), long(minutes / 2)];
    const raceWeek = [eventRide(WEDNESDAY, "Synthetic Century", 330)];
    return resultOf(
      "taper-cut",
      riders([usual, usual, usual, weekBefore, raceWeek], century("1999-02-03")),
    );
  };

  it("are not measured against a heavier week that ends inside them", () => {
    expect(cutTo(200)).toBe("fail 5");
    expect(cutTo(150)).toBe("pass");
  });
});

describe("the rides up to an event with two free days", () => {
  const days = [TUESDAY, WEDNESDAY, THURSDAY, SATURDAY, SUNDAY] as const;
  const usual = days.map((day) => easyRide(day, 60));
  const raceWeek = (...rides: readonly WrittenRide[]) =>
    resultOf(
      "taper-keeps-rides",
      riders([usual, usual, usual, [...rides, eventRide(SUNDAY, "Synthetic Century", 330)]], {
        ...century("1999-01-31"),
        rules: [daysOff("1999-01-26", "1999-01-27")],
      }),
    );

  it("are the two rides and the event, give or take one", () => {
    expect(raceWeek()).toBe("fail 4");
    expect(raceWeek(easyRide(THURSDAY, 40))).toBe("pass");
  });
});

describe("the day of the event", () => {
  it("is no place for a hard ride", () => {
    const week = [intervals(3, 12, 91), eventRide(SATURDAY, "Synthetic Century", 330)];
    const { plan, athlete } = riders([week], century("1999-01-09"));
    const { dates } = hardRidePlacesIn(plan.weeks[0], plan, athlete, PROVISIONAL_THRESHOLDS);
    expect(dates).toEqual(["1999-01-05", "1999-01-06", "1999-01-07"]);
  });
});

describe("an easier week that days off take whole", () => {
  it("is not judged, because it leaves no choice", () => {
    const usual = [easy(100), long(200)];
    const depth = (athlete: Partial<AthleteCard>) =>
      resultOf("recovery-week-depth", riders([usual, usual, usual, [], usual], athlete));
    expect(depth({ rules: [daysOff("1999-01-25", "1999-01-31")] })).toBe("not-applicable");
    expect(depth({})).toBe("fail 4");
  });
});

describe("a week with nothing but the own group ride", () => {
  it("may be called easier although it is not much lighter", () => {
    const called = (...rides: readonly WrittenRide[]) => {
      const club = groupRide(THURSDAY, 200);
      const { plan, athlete } = riders(
        [
          [club, easy(60)],
          [club, ...rides],
        ],
        {
          rules: [groupRideRule(THURSDAY, 200)],
        },
      );
      const labelled = inWeeks([2], (week) => ({ ...week, claimedEasier: true }), plan);
      return resultOf("labels-match-content", { plan: labelled, athlete });
    };
    expect(called()).toBe("pass");
    expect(called(easy(20))).toBe("fail 2");
  });
});

describe("a block that starts in a week cut by a limit", () => {
  const thirdWeek = (longRide: number) =>
    riders([[easy(100), long(200)], [easy(60)], [easy(100), long(longRide)]], {
      rideDays: { kind: "chosen", weekdays: [SATURDAY, SUNDAY] },
      rules: [upTo(140, "1999-01-18", "1999-01-24")],
    });

  it("needs no growth above the part that fits", () => {
    expect(resultOf("load-rises", thirdWeek(140))).toBe("pass");
    expect(resultOf("load-rises", thirdWeek(130))).toBe("fail 3");
  });

  it("is told how much lighter it may be", () => {
    expect(firstViolationOf("load-rises", thirdWeek(130))).toMatchObject({
      expected: { atLeast: -20, atMost: 10 },
    });
  });
});

describe("a block that starts after one whose start filled the hours", () => {
  it("may carry much more load in fewer minutes", () => {
    const loads = (weeklyMinutesLimit: number) =>
      resultOf(
        "load-rises",
        riders([[easy(100), long(200)], [easy(60)], [intervals(4, 15, 95), long(170)]], {
          weeklyMinutesLimit,
        }),
      );
    expect(loads(300)).toBe("pass");
    expect(loads(900)).toBe("fail 3");
  });
});

describe("a limit that leaves room for one of two rides", () => {
  it("takes the one with the largest possible load", () => {
    const ride = (weekday: number, least: number, most: number) => ({
      weekday,
      minutes: 60,
      load: { ownRide: null, least, most },
    });
    const { taken } = loadsInTheRoom([60], {
      rides: [ride(TUESDAY, 10, 100), ride(SATURDAY, 50, 60)],
      roomPerDay: [60, 60],
      roomOnWeekday: new Map([
        [TUESDAY, 60],
        [SATURDAY, 60],
      ]),
    });
    expect(taken.map(({ most }) => most)).toEqual([100, 0]);
  });
});

describe("a load that jumps", () => {
  it("is not compared with the load before the time off", () => {
    const secondWeek = (athlete: Partial<AthleteCard>) =>
      firstViolationOf("load-ramp", riders([[easy(100)], [easy(200)]], athlete))?.problem;
    const recentWeeklyLoad = 100;
    expect(secondWeek({ recentWeeklyLoad, weeksOff: 3 })).toContain("the load of week 1");
    expect(secondWeek({ recentWeeklyLoad })).toContain("the athlete's recent weekly load");
  });

  it("asks for the steps before it asks what the athlete can carry after empty weeks", () => {
    const weeks = [[easy(100)], [], [], [], [], [easy(100)]];
    expect(resultOf("load-ramp", riders([...weeks, [withoutSteps(105)]]))).toBe(NO_LOAD);
    expect(resultOf("load-ramp", riders([...weeks, [easy(105)]]))).toBe(
      "missing: the load the athlete can carry after weeks without rides",
    );
  });
});
