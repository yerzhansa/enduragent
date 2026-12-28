import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import type { Weekday } from "../../../src/plan-scorecard/plan.js";
import { PROMISE_CHECKS } from "../../../src/plan-scorecard/promises/index.js";
import { RULE_CONFLICTS } from "../../../src/plan-scorecard/quality/rule-conflicts.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { inSessions, isEvent, lasting, planned } from "../faults/fault.js";
import {
  at,
  easyRide,
  effort,
  eventRide,
  keyRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  type WrittenPlan,
  type WrittenRide,
} from "../plans/written-plan.js";
import { intervals, resultOf, riders } from "./run-check.js";

const MONDAY = 1;
const FRIDAY = 5;

const focusFor = (weeks: number) => ({ kind: "focus", focus: "general", weeks }) as const;

const times = <Item>(count: number, item: Item): Item[] =>
  Array.from({ length: count }, () => item);

const weekWithABlock = (): WrittenPlan => {
  const usual = [intervals(3, 12, 91, WEDNESDAY), easyRide(FRIDAY, 90), easyRide(SUNDAY, 150)];
  const block = [MONDAY, WEDNESDAY, FRIDAY, SUNDAY] as const;
  const easier = [easyRide(WEDNESDAY, 60), easyRide(SUNDAY, 90)];
  return riders([usual, usual, block.map((day) => intervals(3, 12, 91, day)), easier], {
    rideDays: { kind: "chosen", weekdays: block },
    goal: focusFor(4),
  });
};

const oneShortHardRide = (): WrittenPlan => {
  const week = [
    intervals(3, 9, 95),
    easyRide(THURSDAY, 90),
    easyRide(SATURDAY, 150),
    easyRide(SUNDAY, 180),
  ];
  return riders(times(4, week), {
    weeklyMinutesLimit: 490,
    goal: focusFor(4),
    maxHardSessionsPerWeek: 1,
    rules: [{ kind: "weekday-minutes", weekday: TUESDAY, minutes: 70 }],
  });
};

const provingPlanUpTo = (minutes: number, from: string, to: string): WrittenPlan => {
  const isShort = (date: string | null) => date !== null && from <= date && date <= to;
  const shorter = inSessions([9, 10, 11, 12], (session) =>
    !isEvent(session) && isShort(session.date) && session.minutes > minutes
      ? lasting(session, minutes)
      : session,
  );
  return planned(shorter, { rules: [{ kind: "dates-minutes", from, to, minutes }] });
};

const threeShortWeeksBefore = (): WrittenPlan => {
  const usual = [intervals(3, 12, 91), easyRide(SATURDAY, 60), easyRide(SUNDAY, 150)];
  const short = [easyRide(TUESDAY, 40), easyRide(SATURDAY, 40)];
  return riders(
    [
      ...times(3, usual),
      ...times(2, [...short, easyRide(SUNDAY, 40)]),
      [...short, eventRide(SUNDAY, "Synthetic Century", 330)],
    ],
    {
      goal: { kind: "event", date: "1999-02-14" },
      eventType: "century",
      rules: [{ kind: "dates-minutes", from: "1999-01-25", to: "1999-02-13", minutes: 40 }],
    },
  );
};

const GROUP_DAYS = [TUESDAY, THURSDAY, SATURDAY] as const;

const withGroupRides = (lastWeek: readonly WrittenRide[], athlete: Partial<AthleteCard>) => {
  const groupRides = GROUP_DAYS.map((weekday): WrittenRide => ({
    ...easyRide(weekday, 120, "Group ride"),
    role: "group-ride",
  }));
  return riders(
    [...times(5, [...groupRides, easyRide(SUNDAY, 120)]), [...groupRides, ...lastWeek]],
    {
      weeklyMinutesLimit: 480,
      goal: focusFor(6),
      rules: GROUP_DAYS.map((weekday) => ({
        kind: "group-ride",
        weekday,
        minutes: 120,
        effort: "easy",
      })),
      ...athlete,
    },
  );
};

const sameShortDays = (): WrittenPlan => {
  const days = [TUESDAY, THURSDAY, SATURDAY] as const;
  const weekOf = (minutes: number) => days.map((day) => easyRide(day, minutes));
  return riders([...times(3, weekOf(60)), weekOf(40)], {
    weeklyMinutesLimit: 180,
    goal: focusFor(4),
    maxHardSessionsPerWeek: 0,
    rideDays: { kind: "chosen", weekdays: days },
    rules: days.map((weekday) => ({ kind: "weekday-minutes", weekday, minutes: 60 })),
  });
};

const hourLongTest = (weekday: Weekday): WrittenRide => {
  const allOut = [effort(5, at(50)), effort(20, { kind: "all-out" })];
  return keyRide(weekday, "FTP test", allOut, { warmUp: 20, coolDown: 15 }, "fitness-test");
};

const testEightDaysBefore = (): WrittenPlan =>
  riders(
    [
      [easyRide(TUESDAY, 60), hourLongTest(THURSDAY), easyRide(SUNDAY, 90)],
      [easyRide(TUESDAY, 45), eventRide(FRIDAY, "Synthetic Race", 120)],
    ],
    {
      testFirst: true,
      goal: { kind: "event", date: "1999-01-15" },
      eventType: "criterium",
      rules: [{ kind: "dates-without-hard", from: "1999-01-04", to: "1999-01-06" }],
    },
  );

const testOnTheOnlyDay = (): WrittenPlan =>
  riders(
    [[hourLongTest(SUNDAY)], ...[145, 150, 155].map((minutes) => [easyRide(SUNDAY, minutes)])],
    {
      testFirst: true,
      rideDays: { kind: "chosen", weekdays: [SUNDAY] },
      recentWeeklyMinutes: 144,
      goal: focusFor(4),
    },
  );

const PLANS: Readonly<Record<string, WrittenPlan>> = {
  "hard-days-a-week": weekWithABlock(),
  "enough-hard-work": oneShortHardRide(),
  "long-ride-peak": provingPlanUpTo(90, "1999-03-07", "1999-03-14"),
  "taper-cut": withGroupRides([eventRide(SUNDAY, "Synthetic Century", 330)], {
    weeklyMinutesLimit: 700,
    goal: { kind: "event", date: "1999-02-14" },
    eventType: "century",
  }),
  "taper-length": threeShortWeeksBefore(),
  "recovery-weeks-exist": withGroupRides([], {}),
  "weeks-not-copied": sameShortDays(),
  "no-test-before-event": testEightDaysBefore(),
  "first-week-fits": testOnTheOnlyDay(),
};

const brokenPromisesOf = ({ plan, athlete }: WrittenPlan) =>
  PROMISE_CHECKS.filter(
    (check) => check.run(plan, athlete, PROVISIONAL_THRESHOLDS).result === "fail",
  ).map(({ id }) => id);

describe("quality rules that a plan may break for a good reason", () => {
  it.each(RULE_CONFLICTS)("$checkId", ({ checkId }) => {
    expect(brokenPromisesOf(PLANS[checkId])).toEqual([]);
    expect(resultOf(checkId, PLANS[checkId])).toMatch(/^fail/u);
  });

  it("have one plan each", () => {
    expect(Object.keys(PLANS)).toEqual(RULE_CONFLICTS.map(({ checkId }) => checkId));
  });
});
