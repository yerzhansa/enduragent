import { describe, expect, it } from "vitest";
import type { AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import { inWeeks, longerWeeks, planned } from "../faults/fault.js";
import { PROVING_PLAN } from "../faults/proving-plan.js";
import { resultOf } from "./run-check.js";

const upTo = (minutes: number, from: string | null, to: string | null): AthleteRule => ({
  kind: "dates-minutes",
  from,
  to,
  minutes,
});

const NEVER_BINDS: readonly (readonly [string, AthleteRule])[] = [
  ["no ride over 5 hours", upTo(300, null, null)],
  ["no ride over 6 hours", upTo(360, null, null)],
  ["no ride over 5 hours until a day after the plan", upTo(300, null, "1999-12-31")],
  ["no ride over 5 hours from a day before the plan", upTo(300, "1998-01-01", null)],
];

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
});
