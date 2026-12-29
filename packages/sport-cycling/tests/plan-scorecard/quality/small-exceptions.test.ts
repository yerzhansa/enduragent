import { describe, expect, it } from "vitest";
import type { AthleteCard, AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import {
  loadsInTheRoom,
  percentThatFits,
  shareOfLoadThatFits,
} from "../../../src/plan-scorecard/quality/what-fits.js";
import { inSessions, inWeeks } from "../faults/fault.js";
import { ftpTest } from "../faults/proving-plan.js";
import {
  at,
  easyRide,
  effort,
  eventRide,
  keyRide,
  SATURDAY,
  sets,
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

describe("the weeks up to an event in a short plan", () => {
  it("do not reach back to before the first day of the plan", () => {
    const heavy = [100, 100, 100].map((minutes, index) =>
      easyRide(([TUESDAY, WEDNESDAY, SATURDAY] as const)[index], minutes),
    );
    const raceWeek = [eventRide(WEDNESDAY, "Synthetic Century", 330)];
    const written = riders(
      [heavy, [easyRide(TUESDAY, 60), easy(60)], raceWeek],
      century("1999-01-20"),
    );
    expect(resultOf("taper-length", written)).toBe("pass");
  });

  it("do reach back to its first day", () => {
    const written = riders(
      [
        [easy(100), long(150)],
        [easy(100), eventRide(SUNDAY, "Synthetic Ultra", 600)],
      ],
      {
        goal: { kind: "event", date: "1999-01-17" },
        eventType: "ultra",
      },
    );
    expect(resultOf("taper-cut", written)).toBe("fail 1");
  });
});

describe("a plan whose only heavy days are its first", () => {
  it("starts the taper before a criterium too early", () => {
    const raceWeek = [easyRide(TUESDAY, 60), eventRide(SATURDAY, "Synthetic Criterium", 60)];
    const written = riders(
      [[easyRide(TUESDAY, 120), easy(240), long(240)], [easyRide(TUESDAY, 60)], raceWeek],
      { goal: { kind: "event", date: "1999-01-23" }, eventType: "criterium" },
    );
    expect(resultOf("taper-length", written)).toBe("fail 2");
  });
});

describe("a plan of 8 weeks with rides in only one of them", () => {
  it("has no second loading week to compare the work with", () => {
    const weeks = Array.from({ length: 7 }, () => []);
    const written = riders([...weeks, [intervals(3, 12, 91), easy(60), long(120)]]);
    expect(resultOf("phases-differ", written)).toBe("not-applicable");
  });
});

describe("a last hard ride whose power rises", () => {
  const rising = (from: number, to: number): WrittenRide =>
    keyRide(TUESDAY, "Rising", sets(3, [effort(12, { kind: "ramp", from, to })], 4), {
      warmUp: 15,
      coolDown: 10,
    });
  const raceWeek = (ride: WrittenRide) =>
    resultOf(
      "taper-keeps-intensity",
      riders(
        [
          [intervals(3, 12, 91), long(150)],
          [intervals(3, 13, 91), long(150)],
          [ride, eventRide(SUNDAY, "Synthetic Century", 330)],
        ],
        century("1999-01-24"),
      ),
    );

  it("counts with the middle of the ramp, not with its start or its end", () => {
    expect(raceWeek(rising(82, 100))).toBe("pass");
    expect(raceWeek(rising(80, 92))).toBe("fail 3");
  });
});

describe("a plan without rides of its own", () => {
  it("passes and fails nothing", () => {
    const event = eventRide(SUNDAY, "Synthetic Century", 330);
    const onlyTheEvent = riders([[event]], century("1999-01-10"));
    const judgedIn = (written: WrittenPlan) =>
      QUALITY_CHECKS.map(({ id }) => id).filter((id) =>
        ["pass", "fail"].includes(runCheck(id, written).result),
      );
    expect(judgedIn(riders([[]]))).toEqual([]);
    expect(judgedIn(onlyTheEvent)).toEqual([]);
  });

  it("passes and fails nothing when the event is weeks away", () => {
    const weeks = [...Array.from({ length: 9 }, () => []), [eventRide(SUNDAY, "Event", 330)]];
    const written = riders(weeks, century("1999-03-14"));
    expect(resultOf("long-ride-peak", written)).toBe("not-applicable");
  });

  it("is told whether the event or the weeks before it are missing", () => {
    const event = eventRide(SUNDAY, "Synthetic Century", 330);
    expect(runCheck("taper-cut", riders([[long(100)]]))).toMatchObject({
      reason: "The plan does not lead to an event.",
    });
    expect(runCheck("taper-cut", riders([[event]], century("1999-01-10")))).toMatchObject({
      reason: "The plan has no loading week before race week.",
    });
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

describe("a fitness test in the place of a key session of the same length", () => {
  it("is another week, not a copy", () => {
    const test = ftpTest(TUESDAY);
    const key = keyRide(TUESDAY, "20 min", [effort(5, at(50)), effort(20, at(97))], {
      warmUp: 15,
      coolDown: 15,
    });
    const copies = (...rides: readonly WrittenRide[]) =>
      resultOf("weeks-not-copied", riders(rides.map((ride) => [ride, long(100)])));
    expect(key.minutes).toBe(test.minutes);
    expect(copies(test, test)).toBe("fail 2");
    expect(copies(key, test)).toBe("pass");
    expect(copies(test, key)).toBe("pass");
  });
});

describe("the usual number of rides", () => {
  it("is the middle one of all loading weeks, not that of the week in the middle", () => {
    const days = [TUESDAY, WEDNESDAY, THURSDAY, SATURDAY, SUNDAY] as const;
    const week = (rides: number) =>
      days.slice(-rides).map((day) => easyRide(day, Math.round(300 / rides)));
    const raceWeek = [easyRide(THURSDAY, 60), eventRide(SUNDAY, "Synthetic Century", 330)];
    const plan = riders([week(3), week(5), week(3), raceWeek], century("1999-01-31"));
    expect(resultOf("taper-keeps-rides", plan)).toBe("pass");
  });
});

describe("the longest ride of recent weeks", () => {
  it("is not known when it is zero minutes", () => {
    const start = (longestRecentRideMinutes: number) =>
      resultOf("long-ride-start", riders([[long(100)]], { longestRecentRideMinutes }));
    expect(start(0)).toBe("missing: the athlete's longest ride in the last 30 days");
    expect(start(100)).toBe("pass");
  });
});

describe("the work that the goal needs", () => {
  const forAHigherFtp = (weeks: readonly (readonly WrittenRide[])[]) =>
    riders(weeks, { goal: { kind: "focus", focus: "raise-ftp", weeks: weeks.length } });
  const key = [intervals(3, 12, 97), long(100)];
  const rest = [easy(60), long(100)];

  it("is too late when only the first weeks have key sessions", () => {
    const plan = forAHigherFtp([key, key, key, rest, rest, rest, rest, rest, rest]);
    expect(runCheck("specific-work-late", plan)).toMatchObject({
      violations: [{ place: { week: 6 }, measured: 0 }, { place: { week: 1 } }],
    });
  });

  it("is not asked of a plan shorter than 8 weeks", () => {
    expect(resultOf("specific-work-late", forAHigherFtp(Array(7).fill(key)))).toBe(
      "not-applicable",
    );
    expect(resultOf("specific-work-late", forAHigherFtp(Array(8).fill(key)))).toBe("fail 1");
  });
});

describe("a load that jumps in the fifth week", () => {
  it("is compared with the last 4 weeks, and no longer with the weeks before the plan", () => {
    const weeks = [100, 105, 110, 115, 200].map((minutes) => [long(minutes)]);
    const jump = firstViolationOf("load-ramp", riders(weeks, { recentWeeklyLoad: 130 }));
    expect(jump).toMatchObject({
      place: { week: 5 },
      problem: expect.stringContaining("the load of week 4, the heaviest of the 4 weeks before it"),
    });
  });
});

describe("a plan of three weeks before an event", () => {
  it("is too short to place the longest ride", () => {
    const week = [easy(60), long(200)];
    const raceWeek = [eventRide(SUNDAY, "Synthetic Century", 330)];
    const peakIn = (weeks: number, date: string) =>
      resultOf("long-ride-peak", riders([...Array(weeks).fill(week), raceWeek], century(date)));
    expect(peakIn(2, "1999-01-24")).toBe("not-applicable");
    expect(peakIn(3, "1999-01-31")).toBe("fail 3");
  });
});

describe("a limit that leaves fewer days than a week has rides", () => {
  it("is thought to take the longest rides, whatever their order", () => {
    const rides = [200, 60].map((minutes, index) => ({
      weekday: null,
      minutes,
      load: { ownRide: null, least: index, most: index },
    }));
    const room = { roomPerDay: [300], roomOnWeekday: new Map() };
    for (const each of [rides, [...rides].reverse()])
      expect(
        percentThatFits(room, { rides: each, roomPerDay: [300, 300], roomOnWeekday: new Map() }),
      ).toBeCloseTo((60 * 100) / 260);
  });
});

describe("a block that starts right after a week with less room", () => {
  const plan = (limit: AthleteRule, ...later: readonly (readonly WrittenRide[])[]) =>
    resultOf(
      "load-rises",
      riders([[easy(100), long(200)], [easy(60)], [easy(90), long(150)], ...later], {
        rideDays: { kind: "chosen", weekdays: [SATURDAY, SUNDAY] },
        rules: [limit],
      }),
    );
  const inTheSecondWeek = (minutes: number) => upTo(minutes, "1999-01-11", "1999-01-17");
  const heavyWeek = [easy(200), long(400)];

  it("is not compared when that week could hold 30 percent less than the loading week before", () => {
    expect(plan(inTheSecondWeek(100))).toBe("not-applicable");
  });

  it("is compared when that week could hold more, however heavy the later weeks are", () => {
    expect(plan(inTheSecondWeek(130))).toBe("fail 3");
    expect(plan(inTheSecondWeek(130), heavyWeek)).toBe("fail 3");
  });

  it("is compared when only the week after its start is limited", () => {
    expect(plan(upTo(100, "1999-01-25", "1999-01-31"), [easy(100), long(160)])).toBe("fail 3");
  });
});

describe("an easy ride without steps that the plan calls easy", () => {
  it("cannot hide a key session, so a copy is still a copy", () => {
    const { plan, athlete } = riders([[long(100)], [long(100)]]);
    const statedEasy = inSessions(
      [1, 2],
      (session) => ({ ...session, steps: null, statedEffort: "easy" }),
      plan,
    );
    expect(resultOf("weeks-not-copied", { plan: statedEasy, athlete })).toBe("fail 2");
  });
});

describe("three key sessions of a week without a reason", () => {
  it("are three sessions without a reason, and do not share one", () => {
    const { plan, athlete } = riders([
      [intervals(3, 12, 91), intervals(3, 12, 91, THURSDAY), intervals(3, 12, 91, SATURDAY)],
      [long(100)],
    ]);
    const silent = inSessions(
      [1, 2],
      (session, week) => ({ ...session, claimedPurpose: week.number === 1 ? "" : "Endurance" }),
      plan,
    );
    expect(runCheck("key-sessions-say-why", { plan: silent, athlete })).toMatchObject({
      violations: [1, 2, 3].map(() => ({ problem: "the key session states no reason" })),
    });
  });
});

describe("a week with more room than the week before it", () => {
  it("has room for all its rides, and not for more than all", () => {
    const rides = [60, 90].map((minutes) => ({
      weekday: null,
      minutes,
      load: { ownRide: null, least: minutes, most: minutes },
    }));
    const reference = { rides, roomPerDay: [90, 30], roomOnWeekday: new Map() };
    const room = { roomPerDay: [90, 90], roomOnWeekday: new Map() };
    expect(percentThatFits(room, reference)).toBe(100);
  });
});

describe("the load that fits when the rides have no day", () => {
  it("is that of the shortest rides, because the longer ones lose their day", () => {
    const rides = [60, 200].map((minutes) => ({
      weekday: null,
      minutes,
      load: { ownRide: null, least: minutes, most: minutes },
    }));
    const reference = { rides, roomPerDay: [300, 300], roomOnWeekday: new Map() };
    const { least, most } = shareOfLoadThatFits(
      { roomPerDay: [300], roomOnWeekday: new Map() },
      reference,
    );
    expect([least, most]).toEqual([60 / 260, 60 / 260]);
  });
});
