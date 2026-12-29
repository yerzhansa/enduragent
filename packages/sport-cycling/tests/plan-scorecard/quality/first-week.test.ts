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
import { easy, intervals, long, NO_LOAD, resultOf, riders, runCheck } from "./run-check.js";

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

describe("a first week in the 14 days before the event", () => {
  const firstWeek = (minutes: number, date: string, athlete: Partial<AthleteCard> = {}) =>
    resultOf(
      "first-week-fits",
      riders([[easy(minutes / 3), long((minutes * 2) / 3)], [easy(60)], [easy(30)]], {
        goal: { kind: "event", date },
        recentWeeklyMinutes: 300,
        ...athlete,
      }),
    );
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

  it("does not ask for the type to say that the week is too heavy", () => {
    expect(firstWeek(345, THIRTEEN_DAYS)).toBe("fail 1");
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
