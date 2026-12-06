import { describe, expect, it } from "vitest";
import {
  rulesFor,
  type CreationAvailability,
  type CreationLimitRule,
  type CreationLimits,
  type DayRule,
} from "../src/creation-limits.js";

const SEED = 0x5eed_0094;
const CASES = 500;
const DAY_MS = 86_400_000;
const STRICTNESS = { none: 0, endurance: 1, easy: 2 } as const;

type Random = () => number;

function mulberry32(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const int = (random: Random, min: number, max: number): number =>
  min + Math.floor(random() * (max - min + 1));
const pick = <T>(random: Random, values: readonly T[]): T =>
  values[int(random, 0, values.length - 1)]!;
const civilDate = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);
const dateKey = (day: number): number => Number(civilDate(day).replaceAll("-", ""));
const isoWeekday = (day: number): number => new Date(day * DAY_MS).getUTCDay() || 7;
const strictness = (day: DayRule): number => STRICTNESS[day.hardReplacement ?? "none"];

function shuffled<T>(random: Random, values: readonly T[]): T[] {
  const copy = [...values];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = int(random, 0, index);
    [copy[index], copy[other]] = [copy[other]!, copy[index]!];
  }
  return copy;
}

function minutes(random: Random): number {
  const roll = random();
  if (roll < 0.2) return int(random, 1, 1_440) + 0.5;
  if (roll < 0.35) return (int(random, 1, 72) / 3) * 60;
  return int(random, 1, 600);
}

function window(random: Random, around: number): { start?: string; end?: string } {
  const start = around + int(random, -10, 10);
  const end = start + int(random, 0, 10);
  return {
    ...(random() < 0.6 ? { start: civilDate(start) } : {}),
    ...(random() < 0.6 ? { end: civilDate(end) } : {}),
  };
}

function rule(random: Random, around: number): CreationLimitRule {
  const day = int(random, 1, 7);
  const near = around + int(random, -10, 10);
  switch (pick(random, ["weekday", "date", "restriction"] as const)) {
    case "weekday":
      return pick(random, [
        { kind: "weekday-duration", day, minutes: minutes(random) },
        { kind: "weekday-unavailable", day },
        { kind: "hard-weekday", day },
        {
          kind: "fixed-ride",
          day,
          minutes: minutes(random),
          effort: pick(random, ["easy", "hard"]),
        },
      ] as const);
    case "date":
      return pick(random, [
        { kind: "time-off", start: civilDate(near), end: civilDate(near + int(random, 0, 10)) },
        { kind: "date-duration", date: civilDate(near), minutes: minutes(random) },
      ] as const);
    case "restriction":
      return pick(random, [
        { kind: "no-training", ...window(random, around) },
        { kind: "no-hard-training", ...window(random, around) },
        { kind: "max-duration", minutes: minutes(random), ...window(random, around) },
      ] as const);
  }
}

function availability(random: Random): CreationAvailability {
  const longestWorkoutHours = random() < 0.8 ? int(random, 2, 16) / 2 : 1 + random() * 7;
  return random() < 0.5
    ? { mode: "flexible", weeklyHoursLimit: 30, longestWorkoutHours }
    : { mode: "fixed", weeklyHoursLimit: 30, longestWorkoutHours, usableWeekdays: [2, 4, 6] };
}

interface Case {
  readonly limits: CreationLimits;
  readonly day: number;
}

function eachCase(check: (generated: Case, random: Random) => void): void {
  const random = mulberry32(SEED);
  for (let index = 0; index < CASES; index += 1) {
    const day = int(random, 9_131, 24_105);
    const rules = Array.from({ length: int(random, 0, 8) }, () => rule(random, day));
    const generated = { limits: { availability: availability(random), rules }, day };
    try {
      check(generated, random);
    } catch (error) {
      throw new Error(`seed ${SEED} case ${index}: ${JSON.stringify(generated)}`, { cause: error });
    }
  }
}

const withRules = (
  limits: CreationLimits,
  rules: readonly CreationLimitRule[],
): CreationLimits => ({
  ...limits,
  rules,
});
const openDay = (limits: CreationLimits): DayRule => ({
  unavailable: false,
  hardReplacement: null,
  minutes: Math.floor(limits.availability.longestWorkoutHours * 60),
});

function covers(rule: CreationLimitRule, day: number): boolean {
  const date = civilDate(day);
  switch (rule.kind) {
    case "weekday-duration":
    case "weekday-unavailable":
    case "hard-weekday":
    case "fixed-ride":
      return rule.day === isoWeekday(day);
    case "time-off":
      return rule.start <= date && date <= rule.end;
    case "date-duration":
      return rule.date === date;
    default:
      return (rule.start ?? date) <= date && date <= (rule.end ?? date);
  }
}

function expectedDay(limits: CreationLimits, rule: CreationLimitRule, day: number): DayRule {
  const open = openDay(limits);
  if (!covers(rule, day)) return open;
  switch (rule.kind) {
    case "weekday-unavailable":
    case "time-off":
    case "no-training":
      return { ...open, unavailable: true };
    case "hard-weekday":
      return { ...open, hardReplacement: "endurance" };
    case "no-hard-training":
      return { ...open, hardReplacement: "easy" };
    case "fixed-ride":
      return open;
    default:
      return {
        ...open,
        minutes: Math.floor(Math.min(limits.availability.longestWorkoutHours * 60, rule.minutes)),
      };
  }
}

function strictest(open: DayRule, days: readonly DayRule[]): DayRule {
  return days.reduce(
    (merged, day) => ({
      unavailable: merged.unavailable || day.unavailable,
      hardReplacement:
        strictness(day) > strictness(merged) ? day.hardReplacement : merged.hardReplacement,
      minutes: Math.min(merged.minutes, day.minutes),
    }),
    open,
  );
}

function noLooser(stricter: DayRule, looser: DayRule): void {
  expect(stricter.unavailable || !looser.unavailable).toBe(true);
  expect(strictness(stricter)).toBeGreaterThanOrEqual(strictness(looser));
  expect(stricter.minutes).toBeLessThanOrEqual(looser.minutes);
}

describe("rulesFor on generated Athlete Rules", () => {
  it("leaves a day with no rules open, capped only by the longest Workout", () => {
    eachCase(({ limits, day }) => {
      expect(rulesFor(withRules(limits, []), dateKey(day))).toEqual(openDay(limits));
    });
  });

  it("applies each kind of rule on exactly the days it covers, ends included", () => {
    eachCase(({ limits, day }) => {
      for (const one of limits.rules) {
        expect(rulesFor(withRules(limits, [one]), dateKey(day))).toEqual(
          expectedDay(limits, one, day),
        );
      }
    });
  });

  it("combines overlapping rules so the strictest wins on every field", () => {
    eachCase(({ limits, day }) => {
      const singles = limits.rules.map((one) => rulesFor(withRules(limits, [one]), dateKey(day)));
      const combined = rulesFor(limits, dateKey(day));
      expect(combined).toEqual(strictest(openDay(limits), singles));
      expect(Number.isInteger(combined.minutes)).toBe(true);
      expect(combined.minutes).toBeLessThanOrEqual(openDay(limits).minutes);
    });
  });

  it("does not depend on the order of the rules", () => {
    eachCase(({ limits, day }, random) => {
      expect(rulesFor(withRules(limits, shuffled(random, limits.rules)), dateKey(day))).toEqual(
        rulesFor(limits, dateKey(day)),
      );
    });
  });

  it("never makes a day stricter when a chip is removed", () => {
    eachCase(({ limits, day }) => {
      const all = rulesFor(limits, dateKey(day));
      for (const removed of limits.rules) {
        const rest = limits.rules.filter((one) => one !== removed);
        noLooser(all, rulesFor(withRules(limits, rest), dateKey(day)));
      }
    });
  });

  it("gives weekday rules the same effect on the same weekday a week later", () => {
    eachCase(({ limits, day }) => {
      const weekly = withRules(
        limits,
        limits.rules.filter((one) => "day" in one),
      );
      expect(rulesFor(weekly, dateKey(day + 7))).toEqual(rulesFor(weekly, dateKey(day)));
    });
  });
});
