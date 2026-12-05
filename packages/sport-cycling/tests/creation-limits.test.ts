import { describe, expect, it } from "vitest";
import {
  creationLimitsOf,
  limitsOfAnswers,
  rulesFor,
  type CreationLimitAnswers,
  type CreationLimitRule,
  type CreationLimits,
  type DayRule,
} from "../src/creation-limits.js";

const MONDAY = 19981207;
const TUESDAY = 19981208;
const WEDNESDAY = 19981209;
const SATURDAY = 19981212;
const NEXT_MONDAY = 19981214;

const OPEN_DAY: DayRule = { unavailable: false, hardReplacement: null, minutes: 180 };

function limits(...rules: CreationLimitRule[]): CreationLimits {
  return {
    availability: { mode: "flexible", weeklyHoursLimit: 8, longestWorkoutHours: 3 },
    rules,
  };
}

describe("one day's limits under the Athlete Rules", () => {
  it("leaves a day open when no rule applies, capped only by the longest Workout", () => {
    expect(rulesFor(limits(), MONDAY)).toEqual(OPEN_DAY);
    expect(
      rulesFor(
        {
          availability: { mode: "flexible", weeklyHoursLimit: 6, longestWorkoutHours: 1.26 },
          rules: [],
        },
        MONDAY,
      ).minutes,
    ).toBe(75);
  });

  it.each<[string, CreationLimitRule, number, Partial<DayRule>]>([
    [
      "weekday-duration",
      { kind: "weekday-duration", day: 2, minutes: 45 },
      TUESDAY,
      { minutes: 45 },
    ],
    [
      "weekday-unavailable",
      { kind: "weekday-unavailable", day: 3 },
      WEDNESDAY,
      { unavailable: true },
    ],
    ["hard-weekday", { kind: "hard-weekday", day: 6 }, SATURDAY, { hardReplacement: "endurance" }],
    [
      "date-duration",
      { kind: "date-duration", date: "1998-12-09", minutes: 45 },
      WEDNESDAY,
      { minutes: 45 },
    ],
    [
      "time-off",
      { kind: "time-off", start: "1998-12-08", end: "1998-12-09" },
      WEDNESDAY,
      { unavailable: true },
    ],
    ["no-training", { kind: "no-training" }, MONDAY, { unavailable: true }],
    ["no-hard-training", { kind: "no-hard-training" }, MONDAY, { hardReplacement: "easy" }],
    ["max-duration", { kind: "max-duration", minutes: 60 }, MONDAY, { minutes: 60 }],
  ])("applies %s on the day it covers and not on others", (_kind, rule, covered, effect) => {
    expect(rulesFor(limits(rule), covered)).toEqual({ ...OPEN_DAY, ...effect });
    const uncovered = rule.kind.startsWith("no-") || rule.kind === "max-duration" ? null : MONDAY;
    if (uncovered !== null) expect(rulesFor(limits(rule), uncovered)).toEqual(OPEN_DAY);
  });

  it("keeps a fixed ride out of the day rules", () => {
    expect(
      rulesFor(limits({ kind: "fixed-ride", day: 6, minutes: 30, effort: "hard" }), SATURDAY),
    ).toEqual(OPEN_DAY);
  });

  it("counts both ends of time off", () => {
    const off = limits({ kind: "time-off", start: "1998-12-08", end: "1998-12-12" });
    expect(rulesFor(off, MONDAY).unavailable).toBe(false);
    expect(rulesFor(off, TUESDAY).unavailable).toBe(true);
    expect(rulesFor(off, SATURDAY).unavailable).toBe(true);
    expect(rulesFor(off, NEXT_MONDAY).unavailable).toBe(false);
  });

  it.each(["no-training", "no-hard-training", "max-duration"] as const)(
    "runs a %s restriction over open and closed windows",
    (kind) => {
      const rule = (window: { start?: string; end?: string }): CreationLimitRule =>
        kind === "max-duration" ? { kind, minutes: 60, ...window } : { kind, ...window };
      const active = (window: { start?: string; end?: string }) =>
        [MONDAY, TUESDAY, WEDNESDAY, SATURDAY, NEXT_MONDAY].map((key) => {
          const day = rulesFor(limits(rule(window)), key);
          return day.unavailable || day.hardReplacement !== null || day.minutes < OPEN_DAY.minutes;
        });
      expect(active({})).toEqual([true, true, true, true, true]);
      expect(active({ start: "1998-12-09" })).toEqual([false, false, true, true, true]);
      expect(active({ end: "1998-12-08" })).toEqual([true, true, false, false, false]);
      expect(active({ start: "1998-12-08", end: "1998-12-12" })).toEqual([
        false,
        true,
        true,
        true,
        false,
      ]);
      expect(active({ start: "1998-12-09", end: "1998-12-09" })).toEqual([
        false,
        false,
        true,
        false,
        false,
      ]);
    },
  );

  it("lets the strictest of overlapping rules win", () => {
    expect(
      rulesFor(
        limits(
          { kind: "max-duration", minutes: 90, end: "1998-12-31" },
          { kind: "max-duration", minutes: 45, start: "1998-12-09", end: "1998-12-12" },
          { kind: "max-duration", minutes: 30, start: "1998-12-13" },
        ),
        WEDNESDAY,
      ).minutes,
    ).toBe(45);
    expect(
      rulesFor(
        limits(
          { kind: "no-hard-training", end: "1998-12-12" },
          { kind: "no-training", start: "1998-12-09", end: "1998-12-09" },
          { kind: "hard-weekday", day: 3 },
          { kind: "weekday-duration", day: 3, minutes: 50 },
          { kind: "date-duration", date: "1998-12-09", minutes: 40 },
          { kind: "max-duration", minutes: 70 },
        ),
        WEDNESDAY,
      ),
    ).toEqual({ unavailable: true, hardReplacement: "easy", minutes: 40 });
    expect(
      rulesFor(
        limits({ kind: "hard-weekday", day: 2 }, { kind: "no-hard-training", end: "1998-12-07" }),
        TUESDAY,
      ).hardReplacement,
    ).toBe("endurance");
  });

  it("floors fractional minutes only once, after the strictest cap", () => {
    expect(
      rulesFor(
        limits(
          { kind: "max-duration", minutes: 79.99 },
          { kind: "weekday-duration", day: 1, minutes: 80 },
        ),
        MONDAY,
      ).minutes,
    ).toBe(79);
  });
});

describe("v1 answers as Athlete Rules", () => {
  const answers: CreationLimitAnswers = {
    availability: {
      mode: "fixed",
      weeklyHoursLimit: 6,
      longestWorkoutHours: 2,
      usableWeekdays: [1, 3, 6],
    },
    restriction: { kind: "none" },
    commitments: { kind: "none" },
  };

  it("keeps only the availability fields and turns none into no rules", () => {
    const withKind = {
      ...answers,
      availability: { ...answers.availability, kind: "availability" },
    };
    expect(limitsOfAnswers(withKind)).toEqual({
      availability: {
        mode: "fixed",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        usableWeekdays: [1, 3, 6],
      },
      rules: [],
    });
    expect(
      limitsOfAnswers({
        ...answers,
        availability: { mode: "flexible", weeklyHoursLimit: 8, longestWorkoutHours: 3 },
      }).availability,
    ).toEqual({ mode: "flexible", weeklyHoursLimit: 8, longestWorkoutHours: 3 });
  });

  it("reads a restriction's end date as an open-start window and hours as raw minutes", () => {
    expect(
      limitsOfAnswers({ ...answers, restriction: { kind: "no-training", endDate: "1998-12-20" } })
        .rules,
    ).toEqual([{ kind: "no-training", end: "1998-12-20" }]);
    expect(
      limitsOfAnswers({ ...answers, restriction: { kind: "no-hard-training" } }).rules,
    ).toEqual([{ kind: "no-hard-training" }]);
    expect(
      limitsOfAnswers({ ...answers, restriction: { kind: "max-duration", hours: 4 / 3 } }).rules,
    ).toEqual([{ kind: "max-duration", minutes: (4 / 3) * 60 }]);
  });

  it("keeps confirmed commitments and drops ones still waiting for clarification", () => {
    const rules = [
      { kind: "weekday-duration", day: 3, minutes: 37.5 },
      { kind: "time-off", start: "1998-12-24", end: "1998-12-27" },
    ] as const;
    expect(
      limitsOfAnswers({
        ...answers,
        restriction: { kind: "max-duration", hours: 1.5, endDate: "1998-12-20" },
        commitments: {
          kind: "interpreted",
          text: "Limits",
          status: "confirmed",
          rules: [...rules],
        },
      }).rules,
    ).toEqual([...rules, { kind: "max-duration", minutes: 90, end: "1998-12-20" }]);
    expect(
      limitsOfAnswers({
        ...answers,
        commitments: { kind: "interpreted", text: "Limits", status: "clarify", rules: [...rules] },
      }).rules,
    ).toEqual([]);
  });

  it("reads v1 answers and converted limits the same way", () => {
    const v1: CreationLimitAnswers = {
      ...answers,
      restriction: { kind: "no-hard-training", endDate: "1998-12-09" },
      commitments: {
        kind: "interpreted",
        text: "Limits",
        status: "confirmed",
        rules: [{ kind: "weekday-unavailable", day: 6 }],
      },
    };
    const converted = limitsOfAnswers(v1);
    expect(creationLimitsOf(converted)).toBe(converted);
    for (const key of [MONDAY, TUESDAY, WEDNESDAY, SATURDAY, NEXT_MONDAY]) {
      expect(rulesFor(v1, key)).toEqual(rulesFor(converted, key));
    }
    expect(rulesFor(v1, WEDNESDAY)).toEqual({
      unavailable: false,
      hardReplacement: "easy",
      minutes: 120,
    });
    expect(rulesFor(v1, SATURDAY)).toEqual({
      unavailable: true,
      hardReplacement: null,
      minutes: 120,
    });
  });
});
