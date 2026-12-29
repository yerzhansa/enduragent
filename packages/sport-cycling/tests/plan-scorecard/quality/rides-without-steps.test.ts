import { describe, expect, it } from "vitest";
import { effortOf } from "../../../src/plan-scorecard/intensity.js";
import type { Effort, PlanSession, Weekday } from "../../../src/plan-scorecard/plan.js";
import { QUALITY_CHECKS } from "../../../src/plan-scorecard/quality/index.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { copiedOnto, inSessions, isKeySession, isTest, planned } from "../faults/fault.js";
import { PROVING_PLAN } from "../faults/proving-plan.js";
import { PLAN_A } from "../plans/plan-a.js";
import { PLAN_B } from "../plans/plan-b.js";
import { PLAN_C } from "../plans/plan-c.js";
import { TWELVE_WEEK_EXAMPLE } from "../plans/twelve-week-example.js";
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
  NO_STEPS,
  resultOf,
  riders,
  upTo,
} from "./run-check.js";

const isHard = (session: PlanSession) =>
  isKeySession(session) || isTest(session) || /^\d+ x /u.test(session.name);

const withoutSteps = (weeks: readonly number[], { plan, athlete }: WrittenPlan): WrittenPlan => ({
  plan: inSessions(
    weeks,
    (session) => (isHard(session) ? { ...session, steps: null, statedEffort: "hard" } : session),
    plan,
  ),
  athlete,
});

describe("a plan with steps for its first weeks only", () => {
  it("is not called a copy, and does not pass", () => {
    const written = withoutSteps([4, 5, 6, 7, 8, 9, 10, 11, 12], TWELVE_WEEK_EXAMPLE);
    expect(resultOf("weeks-not-copied", written)).toBe(NO_STEPS);
  });
});

describe("a block of copies whose steps are missing", () => {
  const copies = planned(copiedOnto(5, [6, 7]));

  it("does not hide that the block does not grow", () => {
    expect(resultOf("key-sessions-progress", copies)).toBe("fail 7");
    expect(resultOf("key-sessions-progress", withoutSteps([5, 6, 7], copies))).toBe(NO_STEPS);
  });
});

describe("a week that copies the week before it but for one ride without steps", () => {
  it("cannot be cleared by the length of that ride", () => {
    const work = sets(3, [effort(12, at(91))], 4);
    const ride = (warmUp: number) => keyRide(TUESDAY, "3 x 12", work, { warmUp, coolDown: 10 });
    const plan = riders([
      [ride(10), long(100)],
      [ride(30), long(100)],
    ]);
    expect(resultOf("weeks-not-copied", plan)).toBe("fail 2");
    expect(resultOf("weeks-not-copied", withoutSteps([2], plan))).toBe(NO_STEPS);
  });

  it("cannot be cleared by 3 easy minutes", () => {
    const plan = (first: WrittenRide) => riders([[first], [easy(33)]]);
    expect(resultOf("weeks-not-copied", plan(easy(30)))).toBe("fail 2");
    expect(resultOf("weeks-not-copied", plan({ ...easy(30), steps: null }))).toBe(NO_STEPS);
  });
});

describe("a ride of unknown effort", () => {
  const unknown = { ...easyRide(THURSDAY, 60), steps: null };
  const second = (longRide: number) =>
    riders([
      [intervals(3, 12, 91), unknown, long(100)],
      [intervals(5, 4, 110), unknown, long(longRide)],
    ]);

  it("does not make a copy of a week with far more easy riding", () => {
    expect(resultOf("weeks-not-copied", second(200))).toBe("pass");
    expect(resultOf("weeks-not-copied", second(100))).toBe(NO_STEPS);
  });

  it("does not hide a second easy ride, or two easy rides that become one", () => {
    const copies = (...weeks: readonly (readonly WrittenRide[])[]) =>
      resultOf("weeks-not-copied", riders(weeks.map((rides) => [...rides, unknown])));
    expect(copies([long(100)], [long(100), easy(90)])).toBe("pass");
    expect(copies([long(100), easy(100)], [long(200)])).toBe("pass");
    expect(copies([long(100)], [long(100), easy(60)])).toBe(NO_STEPS);
  });
});

describe("a kind of session that seems to grow before a ride without steps", () => {
  it("may have come back to its old dose in that ride", () => {
    const plan = riders([
      [intervals(3, 12, 91), long(100)],
      [intervals(3, 14, 91), long(110)],
      [intervals(3, 12, 91), long(120)],
      [intervals(4, 4, 110), long(130)],
    ]);
    expect(resultOf("key-sessions-progress", plan)).toBe("fail 4");
    expect(resultOf("key-sessions-progress", withoutSteps([3], plan))).toBe(NO_STEPS);
  });

  it("has grown for certain when the first and the last week are known", () => {
    const plan = riders([
      [intervals(3, 12, 91), long(100)],
      [intervals(3, 13, 91), long(110)],
      [intervals(3, 14, 91), long(120)],
    ]);
    expect(resultOf("key-sessions-progress", withoutSteps([2], plan))).toBe("pass");
    expect(resultOf("key-sessions-progress", withoutSteps([1], plan))).toBe(NO_STEPS);
    expect(resultOf("key-sessions-progress", withoutSteps([3], plan))).toBe(NO_STEPS);
  });
});

describe("the athlete's own hard ride without steps", () => {
  const groupRide = { ...easy(120), name: "Group ride", role: "group-ride", steps: null } as const;
  const weeks = (...minutes: readonly number[]) =>
    riders(
      minutes.map((each) => [groupRide, long(each)]),
      { rules: [{ kind: "group-ride", weekday: SATURDAY, minutes: 120, effort: "hard" }] },
    );

  it("has the same load in both weeks, so a jump of the other rides is certain", () => {
    expect(resultOf("load-ramp", weeks(200, 300))).toBe("fail 2");
    expect(resultOf("load-ramp", weeks(200, 205))).toBe("pass");
  });

  it("has no known load when it is easy and other rides take its place for a week", () => {
    const rules = [
      { kind: "group-ride", weekday: SATURDAY, minutes: 120, effort: "easy" },
    ] as const;
    const plan = riders([[{ ...groupRide }], [long(130)]], { rules });
    expect(resultOf("load-ramp", plan)).toBe(NO_LOAD);
  });
});

describe("an own group ride whose effort is known in only one of two weeks", () => {
  it("may have another load in the other week, although it is on the same day", () => {
    const ride = { ...groupRide(THURSDAY, 60), steps: null };
    const resultFor = (id: string, longRides: readonly number[], hardIn: readonly number[]) => {
      const { plan, athlete } = riders(
        longRides.map((minutes) => [ride, long(minutes)]),
        { rules: [groupRideRule(THURSDAY, 60, "hard")] },
      );
      const stated = inSessions(
        hardIn,
        (each) => (each.role === "group-ride" ? { ...each, statedEffort: "hard" } : each),
        plan,
      );
      return resultOf(id, { plan: stated, athlete });
    };
    const ramp = (...hardIn: readonly number[]) => resultFor("load-ramp", [100, 180], hardIn);
    expect([ramp(1, 2), ramp(1), ramp(2)]).toEqual(["fail 2", NO_LOAD, NO_LOAD]);
    const rises = (...hardIn: readonly number[]) => resultFor("load-rises", [150, 150], hardIn);
    expect([rises(1, 2), rises(1), rises(2)]).toEqual(["pass", NO_LOAD, NO_LOAD]);
  });
});

describe("two own easy group rides without steps on different days", () => {
  it("may have different loads, so a week with the one may be heavier than a week with the other", () => {
    const club = (weekday: Weekday) => ({ ...groupRide(weekday, 120), steps: null });
    const rules = [
      groupRideRule(TUESDAY, 120),
      groupRideRule(SATURDAY, 120),
      daysOff("1999-01-05"),
      daysOff("1999-01-16"),
    ];
    const weeks = ([SATURDAY, TUESDAY] as const).map((weekday) => [club(weekday), long(200)]);
    const { plan, athlete } = riders(weeks, { rules });
    const isClub = (each: PlanSession) => each.role === "group-ride";
    const easyClubs = inSessions(
      [1, 2],
      (each) => (isClub(each) ? { ...each, statedEffort: "easy" } : each),
      plan,
    );
    expect(resultOf("load-ramp", { plan: easyClubs, athlete })).toBe(NO_LOAD);
  });
});

describe("a first week 13 days before an event of an unknown type", () => {
  it("asks for the steps when they matter only for one of the types", () => {
    const withoutSteps = { ...easy(30), steps: null };
    const race = eventRide(SATURDAY, "Synthetic Race", 120);
    const plan = riders([[long(185), withoutSteps], [long(120)], [race]], {
      goal: { kind: "event", date: "1999-01-23" },
      recentWeeklyMinutes: 215,
      recentWeeklyLoad: 175,
    });
    expect(resultOf("first-week-fits", plan)).toBe(NO_LOAD);
  });
});

describe("an own group ride whose effort changes on the day that hard riding may start or must stop", () => {
  const weeks = (rides: readonly (readonly [Effort, number])[], from: string, to: string) => {
    const { plan, athlete } = riders(
      rides.map(([, others]) => [groupRide(SATURDAY, 120), long(others)]),
      {
        rules: [groupRideRule(SATURDAY, 120, "hard"), { kind: "dates-without-hard", from, to }],
      },
    );
    const withEffort = plan.weeks.map((week, index) => ({
      ...week,
      sessions: week.sessions.map((each) =>
        each.role === "group-ride" ? { ...each, steps: null, statedEffort: rides[index][0] } : each,
      ),
    }));
    return { plan: { ...plan, weeks: withEffort }, athlete };
  };
  const turnsHard = (before: number, after: number) =>
    weeks(
      [
        ["easy", before],
        ["hard", after],
      ],
      "1999-01-04",
      "1999-01-10",
    );
  const turnsEasy = (before: number, after: number) =>
    weeks(
      [
        ["hard", before],
        ["easy", after],
      ],
      "1999-01-11",
      "1999-01-17",
    );

  it("may or may not be a jump when the ride turns hard", () => {
    const sameRides = weeks(
      [
        ["easy", 60],
        ["easy", 60],
        ["easy", 60],
        ["hard", 60],
      ],
      "1999-01-04",
      "1999-01-24",
    );
    expect(resultOf("load-ramp", sameRides)).toBe(NO_LOAD);
    expect(resultOf("load-ramp", turnsHard(200, 240))).toBe(NO_LOAD);
    expect(resultOf("load-ramp", turnsHard(200, 251))).toBe(NO_LOAD);
  });

  it("is a certain jump when the other rides grow more than the ride can hide", () => {
    expect(resultOf("load-ramp", turnsHard(200, 270))).toBe("fail 2");
  });

  it("is no jump when the ride turns easy, unless the other rides may outgrow it", () => {
    expect(resultOf("load-ramp", turnsEasy(200, 200))).toBe("pass");
    expect(resultOf("load-ramp", turnsEasy(200, 240))).toBe("pass");
    expect(resultOf("load-ramp", turnsEasy(200, 258))).toBe(NO_LOAD);
  });

  it("may or may not be a fall when the ride turns easy", () => {
    expect(resultOf("load-rises", turnsEasy(200, 200))).toBe(NO_LOAD);
    expect(resultOf("load-rises", turnsEasy(200, 150))).toBe("fail 2");
    expect(resultOf("load-rises", turnsHard(200, 200))).toBe("pass");
  });

  it("counts what a limit took from the easy ride as a part of the hard one", () => {
    const { plan, athlete: rider } = turnsHard(120, 120);
    const athlete = {
      ...rider,
      rideDays: { kind: "chosen", weekdays: [SATURDAY, SUNDAY] },
    } as const;
    const shortened = inSessions(
      [1],
      (each) => (each.role === "group-ride" ? { ...each, minutes: 60 } : each),
      plan,
    );
    const rules = [...athlete.rules, upTo(60, "1999-01-09", "1999-01-09")];
    expect(resultOf("load-ramp", { plan: shortened, athlete })).toBe("fail 2");
    expect(resultOf("load-ramp", { plan: shortened, athlete: { ...athlete, rules } })).toBe(
      "missing: the athlete's weekly load in recent weeks",
    );
  });
});

describe("an easy ride without steps", () => {
  it("has no known load, because easy riding has a range of power", () => {
    const { plan, athlete } = riders([[long(200)], [long(210)]]);
    const steps = inSessions([2], (each) => ({ ...each, steps: null, statedEffort: "easy" }), plan);
    expect(resultOf("load-ramp", { plan, athlete })).toBe("pass");
    expect(resultOf("load-ramp", { plan: steps, athlete })).toBe(NO_LOAD);
  });
});

describe("the athlete's own ride of unknown effort in race week", () => {
  it("may be the hard ride that race week needs", () => {
    const usual = [intervals(3, 12, 91), long(150)];
    const own = { ...groupRide(THURSDAY, 60), steps: null, statedEffort: null };
    const written = (raceWeek: readonly WrittenRide[]) =>
      riders([usual, usual, [...raceWeek, eventRide(SUNDAY, "Synthetic Race", 60)]], {
        goal: { kind: "event", date: "1999-01-24" },
        eventType: "criterium",
        rules: [groupRideRule(THURSDAY, 60)],
      });
    expect(resultOf("taper-keeps-intensity", written([easy(60), own]))).toBe(NO_STEPS);
    expect(resultOf("taper-keeps-intensity", written([easy(60)]))).toBe("fail 3");
    const keptAndUnclear = written([intervals(2, 12, 91), { ...easy(60), steps: null }]);
    expect(resultOf("taper-keeps-intensity", keptAndUnclear)).toBe("pass");
  });
});

describe("a run of 4 weeks that may all be easy", () => {
  const ride = { ...intervals(3, 12, 91), steps: null };
  const fourWeeks = (weeks: number) =>
    riders([...Array.from({ length: weeks }, () => [ride, long(120)]), [easy(60)]]);

  it("asks for the steps, because 4 weeks are allowed only without key sessions", () => {
    expect(resultOf("recovery-weeks-exist", fourWeeks(3))).toBe("pass");
    expect(resultOf("recovery-weeks-exist", fourWeeks(4))).toBe(NO_STEPS);
    expect(resultOf("recovery-weeks-exist", fourWeeks(5))).toBe("fail 5");
  });
});

describe("a day whose load is not known", () => {
  it("may be like the other days at a power between the lowest and the highest", () => {
    const known = [
      easyRide(1, 60),
      easyRide(2, 90),
      easyRide(3, 90),
      easyRide(4, 120),
      easyRide(5, 120),
    ];
    const at84Percent = { ...easyRide(6, 60), steps: [effort(60, at(84))] };
    expect(resultOf("days-not-alike", riders([[...known, at84Percent]]))).toBe("fail 1");
    const unclear = { ...at84Percent, steps: null };
    expect(resultOf("days-not-alike", riders([[...known, unclear]]))).toBe(NO_LOAD);
  });

  const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
  const alike = (rides: readonly WrittenRide[]) => resultOf("days-not-alike", riders([rides]));
  const without = (rides: readonly WrittenRide[]) =>
    rides.map((ride) => ({ ...ride, steps: null }));

  it("may be low on one day and high on another", () => {
    const rideOn = (weekday: Weekday, minutes: number, percent: number): WrittenRide => ({
      ...easyRide(weekday, minutes),
      steps: [effort(minutes, at(percent))],
    });
    const lowAndHigh = DAYS.slice(1).map((day) => rideOn(day, 60, day % 2 === 0 ? 65 : 105));
    expect(alike(lowAndHigh)).toBe("pass");
    expect(alike(without(lowAndHigh))).toBe(NO_LOAD);
    const shortAndHard = DAYS.slice(1).map((day) =>
      day % 2 === 0 ? rideOn(day, 100, 65) : rideOn(day, 40, 105),
    );
    expect(alike(shortAndHard)).toBe("fail 1");
    expect(alike(without(shortAndHard))).toBe(NO_LOAD);
  });

  it("may come close to the other days without being equal to one of them", () => {
    const known = [easyRide(1, 270), easyRide(2, 140), easyRide(3, 140)];
    const unknown = without([easyRide(4, 180), easyRide(5, 160), easyRide(6, 180)]);
    expect(alike([...known, ...unknown])).toBe(NO_LOAD);
  });

  it("may be alike at powers between the lowest and the highest, next to longer and shorter days", () => {
    const stated = (rides: readonly (readonly [number, number | null])[]) => ({
      atThesePowers: rides.map(([minutes, percent], index) => ({
        ...easyRide(DAYS[index], minutes),
        steps: [effort(minutes, at(percent ?? 65))],
      })),
      withoutThem: rides.map(([minutes, percent], index) => ({
        ...easyRide(DAYS[index], minutes),
        ...(percent === null ? {} : { steps: null }),
      })),
    });
    const threeUnknown = stated([
      [40, null],
      [90, 76],
      [180, null],
      [50, null],
      [80, 80],
      [80, 80],
      [50, null],
    ]);
    const oneKnown = stated([
      [90, 82],
      [100, 78],
      [100, 78],
      [240, 55],
      [60, null],
      [100, 78],
    ]);
    for (const { atThesePowers, withoutThem } of [threeUnknown, oneKnown]) {
      expect(alike(atThesePowers)).toBe("fail 1");
      expect(alike(withoutThem)).toBe(NO_LOAD);
    }
  });

  it("does not matter when the result is the same at every power", () => {
    const twoRides = without([easyRide(2, 60), easyRide(6, 90)]);
    expect(alike(twoRides)).toBe("pass");
    const everyDay = DAYS.map((day) => easyRide(day, 60));
    expect(alike([...everyDay.slice(1), ...without(everyDay.slice(0, 1))])).toBe("fail 1");
  });

  it("cannot be alike for certain when the day itself is missing", () => {
    const { plan, athlete } = riders([DAYS.map((day) => easyRide(day, 60))]);
    const withoutDays = inSessions([1], (session) => ({ ...session, date: null }), plan);
    expect(resultOf("days-not-alike", { plan: withoutDays, athlete })).toBe(
      "missing: the day of each ride",
    );
  });
});

const WRITTEN = [
  ["the proving plan", PROVING_PLAN],
  ["Plan A", PLAN_A],
  ["Plan B", PLAN_B],
  ["Plan C", PLAN_C],
  ["the 12-week example", TWELVE_WEEK_EXAMPLE],
] as const;

type Pick = (session: PlanSession, week: number) => boolean;

describe("steps that go missing", () => {
  const isHardRide: Pick = (session) => effortOf(session, PROVISIONAL_THRESHOLDS) === "hard";
  const without = ({ plan, athlete }: WrittenPlan, isPicked: Pick, isStated: boolean) => {
    const statedEffort = (session: PlanSession) => (isHardRide(session, 0) ? "hard" : "easy");
    return {
      athlete,
      plan: inSessions(
        plan.weeks.map(({ number }) => number),
        (session, week) =>
          session.steps !== null && isPicked(session, week.number)
            ? { ...session, steps: null, statedEffort: isStated ? statedEffort(session) : null }
            : session,
        plan,
      ),
    };
  };
  const kindsOf = ({ plan, athlete }: WrittenPlan) =>
    QUALITY_CHECKS.map((check) => check.run(plan, athlete, PROVISIONAL_THRESHOLDS).result);

  it.each(WRITTEN)("never turn a pass into a fail or a fail into a pass: %s", (_name, written) => {
    const { weeks } = written.plan;
    const picks: readonly Pick[] = [
      () => true,
      isHardRide,
      ...weeks.flatMap(({ number }): Pick[] => [
        (session, week) => week === number && isHardRide(session, week),
        (session, week) => week >= number && isHardRide(session, week),
        (session, week) => week <= number && isHardRide(session, week),
      ]),
      ...weeks.flatMap(({ sessions }) =>
        sessions.map(
          (picked): Pick =>
            (session) =>
              session.id === picked.id,
        ),
      ),
    ];
    const full = kindsOf(written);
    const flips = picks.flatMap((isPicked) =>
      [true, false].flatMap((isStated) =>
        kindsOf(without(written, isPicked, isStated)).flatMap((result, index) => {
          const pair = `${full[index]} to ${result}`;
          return pair === "pass to fail" || pair === "fail to pass"
            ? [`${QUALITY_CHECKS[index].id}: ${pair}`]
            : [];
        }),
      ),
    );
    expect(flips).toEqual([]);
  });
});
