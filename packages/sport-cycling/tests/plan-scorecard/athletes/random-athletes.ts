import * as fc from "fast-check";
import type { CreationBuildInput, CreationFocus } from "../../../src/creation-build-input.js";
import type { CreationLimitRule } from "../../../src/creation-limits.js";
import {
  civilDate,
  dateAfter,
  dayNumber,
  daysFrom,
} from "../../../src/plan-scorecard/civil-date.js";

export interface AthleteMix {
  readonly mode: "fixed" | "flexible" | "either";
  readonly rules: "none" | "some" | "either";
}

export const EVERY_KIND: AthleteMix = { mode: "either", rules: "either" };

type Goal = CreationBuildInput["goal"];
type Week = CreationBuildInput["week"];
type Overrides = CreationBuildInput["overrides"];

const FIRST_TODAY = dayNumber("1996-01-01");
const LAST_TODAY = dayNumber("2004-12-31");
const LONGEST_HORIZON_DAYS = 215;
const LATEST_START_DAYS = 28;
const FOCUSES: readonly CreationFocus[] = ["raise-ftp", "endurance", "climbing", "general"];
const ALL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

const halves = (from: number, to: number) =>
  fc.integer({ min: from * 2, max: to * 2 }).map((half) => half / 2);

const weeklyHours = fc.oneof(
  { weight: 8, arbitrary: halves(3, 14) },
  { weight: 1, arbitrary: halves(1, 3) },
  { weight: 1, arbitrary: halves(14, 30) },
);

const weekday = fc.constantFrom(...ALL_WEEKDAYS);
const baseline = fc.constantFrom(
  "regular" as const,
  "occasional" as const,
  "starting-again" as const,
);

function hours(): fc.Arbitrary<{ weeklyHoursLimit: number; longestWorkoutHours: number }> {
  return weeklyHours.chain((weeklyHoursLimit) =>
    fc.record({
      weeklyHoursLimit: fc.constant(weeklyHoursLimit),
      longestWorkoutHours: halves(1, Math.min(8, weeklyHoursLimit)),
    }),
  );
}

const rideDays = fc.oneof(
  { weight: 9, arbitrary: fc.shuffledSubarray([...ALL_WEEKDAYS], { minLength: 2 }) },
  { weight: 1, arbitrary: weekday.map((day) => [day]) },
);

const fixedWeek: fc.Arbitrary<Week> = fc
  .record({
    hours: hours(),
    usableWeekdays: rideDays,
    baseline,
  })
  .map((week) => ({
    mode: "fixed",
    ...week.hours,
    usableWeekdays: week.usableWeekdays,
    baseline: week.baseline,
  }));

const flexibleWeek: fc.Arbitrary<Week> = fc
  .record({ hours: hours(), baseline })
  .map((week) => ({ mode: "flexible", ...week.hours, baseline: week.baseline }));

function weekOf(mode: AthleteMix["mode"]): fc.Arbitrary<Week> {
  if (mode === "fixed") return fixedWeek;
  return mode === "flexible" ? flexibleWeek : fc.oneof(fixedWeek, flexibleWeek);
}

const planWeeks = fc.oneof(
  { weight: 9, arbitrary: fc.integer({ min: 8, max: 24 }) },
  { weight: 1, arbitrary: fc.integer({ min: 4, max: 7 }) },
);

const daysToEvent = fc.oneof(
  { weight: 8, arbitrary: fc.integer({ min: 50, max: 168 }) },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 49 }) },
  { weight: 1, arbitrary: fc.integer({ min: 169, max: LONGEST_HORIZON_DAYS }) },
);

function goalFrom(today: string): fc.Arbitrary<Goal> {
  return fc.oneof(
    fc.record({
      kind: fc.constant("focus" as const),
      focus: fc.constantFrom(...FOCUSES),
      weeks: planWeeks,
    }),
    daysToEvent.map((days) => ({
      kind: "event" as const,
      name: "Synthetic Gran Fondo",
      date: dateAfter(today, days),
    })),
  );
}

const ruleMinutes = fc.oneof(
  { weight: 8, arbitrary: fc.integer({ min: 20, max: 240 }) },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 19 }) },
  { weight: 1, arbitrary: fc.integer({ min: 241, max: 1440 }) },
);

function datesNear(today: string): fc.Arbitrary<{ start: string; end: string }> {
  return fc
    .record({
      from: fc.integer({ min: -7, max: LONGEST_HORIZON_DAYS }),
      days: fc.oneof(
        { weight: 4, arbitrary: fc.integer({ min: 0, max: 13 }) },
        { weight: 1, arbitrary: fc.integer({ min: 14, max: 60 }) },
      ),
    })
    .map(({ from, days }) => ({
      start: dateAfter(today, from),
      end: dateAfter(today, from + days),
    }));
}

function windowNear(today: string): fc.Arbitrary<{ start?: string; end?: string }> {
  const dates = datesNear(today);
  return fc.oneof(
    { weight: 4, arbitrary: dates },
    { weight: 1, arbitrary: dates.map(({ start }) => ({ start })) },
    { weight: 1, arbitrary: dates.map(({ end }) => ({ end })) },
    { weight: 1, arbitrary: fc.constant({}) },
  );
}

function ruleNear(today: string): fc.Arbitrary<CreationLimitRule> {
  const window = windowNear(today);
  return fc.oneof(
    fc.record({
      kind: fc.constant("weekday-duration" as const),
      day: weekday,
      minutes: ruleMinutes,
    }),
    fc.record({ kind: fc.constant("weekday-unavailable" as const), day: weekday }),
    fc.record({ kind: fc.constant("hard-weekday" as const), day: weekday }),
    fc.record({
      kind: fc.constant("fixed-ride" as const),
      day: weekday,
      minutes: ruleMinutes,
      effort: fc.constantFrom("easy" as const, "hard" as const),
    }),
    datesNear(today).map((dates) => ({ kind: "time-off" as const, ...dates })),
    fc.record({ dates: datesNear(today), minutes: ruleMinutes }).map(({ dates, minutes }) => ({
      kind: "date-duration" as const,
      date: dates.start,
      minutes,
    })),
    datesNear(today).map((dates) => ({ kind: "no-training" as const, ...dates })),
    window.map((dates) => ({ kind: "no-hard-training" as const, ...dates })),
    fc.record({ window, minutes: ruleMinutes }).map(({ window: dates, minutes }) => ({
      kind: "max-duration" as const,
      minutes,
      ...dates,
    })),
  );
}

function rulesFrom(today: string, rules: AthleteMix["rules"]) {
  if (rules === "none") return fc.constant<CreationLimitRule[]>([]);
  const some = fc.array(ruleNear(today), { minLength: 1, maxLength: 6 });
  return rules === "some" ? some : fc.oneof(fc.constant<CreationLimitRule[]>([]), some);
}

const watts = fc.integer({ min: 80, max: 420 });

const ftpChoice = fc.oneof(
  fc.record({ kind: fc.constantFrom("eftp" as const, "typed" as const), watts }),
  fc.record({
    kind: fc.constantFrom("test-first" as const, "by-feel" as const, "intervals-ftp" as const),
  }),
);

function overridesFrom(today: string, goal: Goal): fc.Arbitrary<Overrides> {
  const latestStart =
    goal.kind === "event"
      ? Math.min(LATEST_START_DAYS, daysFrom(today, goal.date))
      : LATEST_START_DAYS;
  return fc.record(
    {
      start: fc.integer({ min: 0, max: latestStart }).map((days) => dateAfter(today, days)),
      ftp: ftpChoice,
      maxHardSessionsPerWeek: fc.constantFrom(1 as const, 2 as const, 3 as const),
    },
    { requiredKeys: [] },
  );
}

function athletesOn(today: string, mix: AthleteMix): fc.Arbitrary<CreationBuildInput> {
  return goalFrom(today).chain((goal) =>
    fc.record({
      goal: fc.constant(goal),
      week: weekOf(mix.mode),
      limits: rulesFrom(today, mix.rules).map((rules) => ({ rules })),
      overrides: overridesFrom(today, goal),
      today: fc.constant(today),
      ftp: fc.option(watts, { nil: null }),
      firstDay: fc.constantFrom(1, 6, 7),
      fingerprintSource: fc.constant(null),
    }),
  );
}

export function randomAthletes(mix: AthleteMix = EVERY_KIND): fc.Arbitrary<CreationBuildInput> {
  return fc
    .integer({ min: FIRST_TODAY, max: LAST_TODAY })
    .chain((day) => athletesOn(civilDate(day), mix));
}

export function sampleAthletes(
  seed: number,
  count: number,
  mix: AthleteMix = EVERY_KIND,
): CreationBuildInput[] {
  return fc.sample(randomAthletes(mix), { seed, numRuns: count });
}
