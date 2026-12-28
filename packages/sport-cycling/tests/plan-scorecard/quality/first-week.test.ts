import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { loadOf } from "../../../src/plan-scorecard/intensity.js";
import type { ScorecardPlan } from "../../../src/plan-scorecard/plan.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import {
  inSessions,
  inWeeks,
  isKeySession,
  longerWeeks,
  planned,
  weekOf,
} from "../faults/fault.js";
import { PROVING_PLAN } from "../faults/proving-plan.js";
import { NO_LOAD, resultOf, runCheck } from "./run-check.js";

const LOAD_OF_WEEK_ONE = weekOf(1).sessions.reduce(
  (sum, session) => sum + loadOf(session, PROVISIONAL_THRESHOLDS).load,
  0,
);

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
    expect(resultFor({ rules }, emptyFirstWeek(1))).toBe("pass");
    expect(resultFor({ rules }, emptyFirstWeek(1.5))).toBe("fail 2");
  });
});

describe("a rider without rides in recent weeks", () => {
  it("is back from time off, so the weeks before it are needed", () => {
    expect(resultFor({ recentWeeklyMinutes: 0 })).toBe(
      "missing: the athlete's weekly minutes before the time off",
    );
  });
});
