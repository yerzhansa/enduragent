import { describe, expect, it } from "vitest";
import type { Weekday } from "../../../src/plan-scorecard/plan.js";
import { PROMISE_CHECKS } from "../../../src/plan-scorecard/promises/index.js";
import { RULE_CONFLICTS } from "../../../src/plan-scorecard/quality/rule-conflicts.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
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

const FRIDAY = 5;

const focusFor = (weeks: number) => ({ kind: "focus", focus: "general", weeks }) as const;

const oneShortHardRide = (): WrittenPlan => {
  const week = [
    intervals(3, 9, 95),
    easyRide(THURSDAY, 90),
    easyRide(SATURDAY, 150),
    easyRide(SUNDAY, 180),
  ];
  return riders([week, week, week, week], {
    weeklyMinutesLimit: 490,
    recentWeeklyMinutes: 460,
    goal: focusFor(4),
    maxHardSessionsPerWeek: 1,
    rules: [
      { kind: "weekday-minutes", weekday: TUESDAY, minutes: 70 },
      ...[WEDNESDAY, THURSDAY, SATURDAY, SUNDAY].map(
        (weekday) => ({ kind: "weekday-without-hard", weekday: weekday as Weekday }) as const,
      ),
    ],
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
  "enough-hard-work": oneShortHardRide(),
  "no-test-before-event": testEightDaysBefore(),
  "first-week-fits": testOnTheOnlyDay(),
};

const brokenPromisesOf = ({ plan, athlete }: WrittenPlan) =>
  PROMISE_CHECKS.filter(
    (check) => check.run(plan, athlete, PROVISIONAL_THRESHOLDS).result === "fail",
  ).map(({ id }) => id);

describe("quality rules that no plan of some athletes can keep", () => {
  it.each(RULE_CONFLICTS)("$checkId", ({ checkId }) => {
    expect(brokenPromisesOf(PLANS[checkId])).toEqual([]);
    expect(resultOf(checkId, PLANS[checkId])).toMatch(/^fail/u);
  });

  it("have one plan each", () => {
    expect(Object.keys(PLANS)).toEqual(RULE_CONFLICTS.map(({ checkId }) => checkId));
  });
});
