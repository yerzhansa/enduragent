import { describe, expect, it } from "vitest";
import { PlanCreationWeekSchema, type PlanCreationWeek } from "@enduragent/coach-contract";
import { addCivilDays } from "@enduragent/engine/sport";
import {
  deriveUsualWeek,
  type UsualWeek,
  type UsualWeekInput,
  type UsualWeekRide,
} from "../src/usual-week.js";

const SEED = 0x5eed_0094;
const CASES = 400;
const DAY_MS = 86_400_000;
const BASELINE_RANK = { "starting-again": 0, occasional: 1, regular: 2 } as const;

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
const dayNumber = (date: string): number => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const daysBetween = (from: string, to: string): number => dayNumber(to) - dayNumber(from);
const isoWeekday = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));
const nearestHalfHour = (seconds: number): number => Math.round(seconds / 1_800) / 2;

function shuffled<T>(random: Random, values: readonly T[]): T[] {
  const copy = [...values];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = int(random, 0, index);
    [copy[index], copy[other]] = [copy[other]!, copy[index]!];
  }
  return copy;
}

function seconds(random: Random): number | null {
  const roll = random();
  if (roll < 0.2) return null;
  if (roll < 0.25) return 0;
  if (roll < 0.35) return int(random, 0, 40_000) + 0.5;
  if (roll < 0.45) return int(random, 14_400, 40_000);
  return int(random, 600, 14_400);
}

function rideOn(random: Random, localDate: string): UsualWeekRide {
  return { localDate, movingSeconds: seconds(random), elapsedSeconds: seconds(random) };
}

function regularRides(random: Random, today: string): UsualWeekRide[] {
  const weekdays = shuffled(random, [1, 2, 3, 4, 5, 6, 7]).slice(0, int(random, 1, 5));
  const firstMonday = addCivilDays(today, -56 - ((isoWeekday(today) + 6) % 7));
  return Array.from({ length: 9 }, (_, week) => week).flatMap((week) =>
    weekdays
      .filter(() => random() < 0.7)
      .map((weekday) => rideOn(random, addCivilDays(firstMonday, week * 7 + weekday - 1))),
  );
}

function scatteredRides(random: Random, today: string): UsualWeekRide[] {
  return Array.from({ length: int(random, 0, 25) }, () =>
    rideOn(random, addCivilDays(today, int(random, -60, 3))),
  );
}

function generatedInput(random: Random): UsualWeekInput {
  const today = addCivilDays("1995-01-01", int(random, 0, 14_975));
  const rides = random() < 0.5 ? regularRides(random, today) : scatteredRides(random, today);
  return { rides, covered: random() < 0.85, preference: null, today, firstDay: int(random, 1, 7) };
}

function preferenceValue(random: Random): Record<string, unknown> {
  const weeklyHoursLimit = int(random, 2, 60) / 2;
  const longestWorkoutHours = int(random, 2, Math.min(16, weeklyHoursLimit * 2)) / 2;
  const shared = {
    weeklyHoursLimit,
    longestWorkoutHours,
    baseline: pick(random, ["regular", "occasional", "starting-again"] as const),
  };
  if (random() < 0.5) return { mode: "flexible", ...shared };
  const usableWeekdays = shuffled(random, [1, 2, 3, 4, 5, 6, 7])
    .slice(0, int(random, 1, 7))
    .sort((left, right) => left - right);
  return { mode: "fixed", usableWeekdays, ...shared };
}

function eachCase(check: (input: UsualWeekInput, random: Random) => void): void {
  const random = mulberry32(SEED);
  for (let index = 0; index < CASES; index += 1) {
    const input = generatedInput(random);
    try {
      check(input, random);
    } catch (error) {
      throw new Error(`seed ${SEED} case ${index}: ${JSON.stringify(input)}`, { cause: error });
    }
  }
}

const rideSeconds = (ride: UsualWeekRide): number =>
  Math.round(ride.movingSeconds ?? ride.elapsedSeconds ?? 0);
const rideDaysOf = (week: PlanCreationWeek | null): readonly number[] =>
  week?.mode === "fixed" ? week.usableWeekdays : [];

function inWindow(input: UsualWeekInput, { window }: UsualWeek): UsualWeekRide[] {
  return input.rides.filter(
    (ride) => window.start <= ride.localDate && ride.localDate <= window.end,
  );
}

function expectedHistoryWeek(input: UsualWeekInput, usualWeek: UsualWeek) {
  const rides = inWindow(input, usualWeek);
  const weekOf = (ride: UsualWeekRide) =>
    Math.floor(daysBetween(usualWeek.window.start, ride.localDate) / 7);
  const weekSeconds = Array.from({ length: 6 }, (_, week) =>
    rides.filter((ride) => weekOf(ride) === week).reduce((sum, ride) => sum + rideSeconds(ride), 0),
  );
  const fullest = [...weekSeconds].sort((left, right) => right - left).slice(0, 3);
  const weeklyHoursLimit = clamp(nearestHalfHour(fullest.reduce((a, b) => a + b, 0) / 3), 1, 30);
  const longest = Math.max(0, ...rides.map(rideSeconds));
  const weeksByWeekday = new Map<number, Set<number>>();
  for (const ride of rides) {
    const weekday = isoWeekday(ride.localDate);
    weeksByWeekday.set(weekday, (weeksByWeekday.get(weekday) ?? new Set()).add(weekOf(ride)));
  }
  const rideDays = [...weeksByWeekday]
    .filter(([, weeks]) => weeks.size >= 3)
    .map(([weekday]) => weekday)
    .sort((left, right) => left - right);
  const riddenWeeks = new Set(rides.map(weekOf)).size;
  return {
    ...(rideDays.length >= 2 ? { mode: "fixed", usableWeekdays: rideDays } : { mode: "flexible" }),
    weeklyHoursLimit,
    longestWorkoutHours: clamp(nearestHalfHour(longest), 1, Math.min(8, weeklyHoursLimit)),
    baseline: riddenWeeks >= 5 ? "regular" : riddenWeeks >= 2 ? "occasional" : "starting-again",
    source: {
      kind: "history",
      windowStart: usualWeek.window.start,
      windowEnd: usualWeek.window.end,
    },
  };
}

describe("deriveUsualWeek on generated ride histories", () => {
  it("looks back over the 6 whole weeks before the week that holds today", () => {
    eachCase((input) => {
      const { window } = deriveUsualWeek(input);
      expect(isoWeekday(window.start)).toBe(input.firstDay);
      expect(daysBetween(window.start, window.end)).toBe(41);
      expect(daysBetween(window.end, input.today)).toBeGreaterThanOrEqual(1);
      expect(daysBetween(window.end, input.today)).toBeLessThanOrEqual(7);
    });
  });

  it("adds up every ride in the window, and only those, into 6 weekly totals", () => {
    eachCase((input) => {
      const usualWeek = deriveUsualWeek(input);
      if (!input.covered) {
        expect(usualWeek.history).toBeNull();
        return;
      }
      const rides = inWindow(input, usualWeek);
      const history = usualWeek.history!;
      expect(history.weeks.map((week) => week.start)).toEqual(
        Array.from({ length: 6 }, (_, week) => addCivilDays(usualWeek.window.start, week * 7)),
      );
      expect(history.weeks.reduce((sum, week) => sum + week.rides, 0)).toBe(rides.length);
      expect(history.weeks.reduce((sum, week) => sum + week.seconds, 0)).toBe(
        rides.reduce((sum, ride) => sum + rideSeconds(ride), 0),
      );
      expect(history.longestRideSeconds).toBe(Math.max(0, ...rides.map(rideSeconds)));
    });
  });

  it("prefills from covered rides as the ADR says, and offers no prefill without them", () => {
    eachCase((input) => {
      const usualWeek = deriveUsualWeek(input);
      if (!input.covered || inWindow(input, usualWeek).length === 0) {
        expect(usualWeek.prefill).toBeNull();
        return;
      }
      const prefill = usualWeek.prefill!;
      expect(PlanCreationWeekSchema.parse(prefill)).toEqual(prefill);
      expect(prefill.longestWorkoutHours).toBeLessThanOrEqual(prefill.weeklyHoursLimit);
      expect(prefill).toEqual(expectedHistoryWeek(input, usualWeek));
    });
  });

  it("does not depend on ride order or on rides outside the window", () => {
    eachCase((input, random) => {
      const usualWeek = deriveUsualWeek(input);
      expect(deriveUsualWeek({ ...input, rides: shuffled(random, input.rides) })).toEqual(
        usualWeek,
      );
      expect(deriveUsualWeek({ ...input, rides: inWindow(input, usualWeek) })).toEqual(usualWeek);
    });
  });

  it("never lowers hours, longest ride, ride days or baseline when one more ride is added", () => {
    eachCase((input, random) => {
      const before = deriveUsualWeek({ ...input, covered: true });
      const extra = rideOn(random, addCivilDays(before.window.start, int(random, 0, 41)));
      const after = deriveUsualWeek({ ...input, covered: true, rides: [...input.rides, extra] });
      const was = before.prefill;
      const now = after.prefill!;
      if (was === null) return;
      expect(now.weeklyHoursLimit).toBeGreaterThanOrEqual(was.weeklyHoursLimit);
      expect(now.longestWorkoutHours).toBeGreaterThanOrEqual(was.longestWorkoutHours);
      expect(rideDaysOf(now)).toEqual(expect.arrayContaining([...rideDaysOf(was)]));
      expect(BASELINE_RANK[now.baseline]).toBeGreaterThanOrEqual(BASELINE_RANK[was.baseline]);
    });
  });

  it("lets a saved schedule preference win over history, and ignores an invalid one", () => {
    eachCase((input, random) => {
      const value = preferenceValue(random);
      const preference = { id: "0000000000000000000000000P", value };
      expect(deriveUsualWeek({ ...input, preference }).prefill).toEqual({
        ...value,
        source: { kind: "preference", preferenceId: preference.id },
      });
      const invalid = { ...preference, value: { ...value, longestWorkoutHours: 8.5 } };
      expect(deriveUsualWeek({ ...input, preference: invalid })).toEqual(deriveUsualWeek(input));
    });
  });

  it("reaches every mode and baseline, so the properties above are not vacuous", () => {
    const seen = new Set<string>();
    eachCase((input) => {
      const { prefill } = deriveUsualWeek(input);
      seen.add(prefill === null ? "none" : `${prefill.mode} ${prefill.baseline}`);
    });
    expect([...seen].sort()).toEqual(
      expect.arrayContaining([
        "fixed occasional",
        "fixed regular",
        "flexible occasional",
        "flexible starting-again",
        "none",
      ]),
    );
  });
});
