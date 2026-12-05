import { addCivilDays, dateKeyFromText, weekdayForDateKey } from "@enduragent/kernel/planning";
import {
  civilText,
  displaceNearestHard,
  isHardKind,
  nearestHard,
  type CreationDraft,
} from "./creation-draft-builder.js";
import { creationLimitsOf, rulesFor, type CreationLimitsOrAnswers } from "./creation-limits.js";
import { raceWindowStartKey } from "./race-window.js";
import { FTP_TEST_MINUTES } from "./workout-steps.js";

type Workout = CreationDraft["weeks"][number]["workouts"][number];
type Week = CreationDraft["weeks"][number];

export type PlanDayRules = CreationLimitsOrAnswers;

export interface ChangeDayLimit {
  readonly unavailable: boolean;
  readonly noHard: boolean;
  readonly minutes: number;
}

export interface ChangeLimits {
  readonly day: (key: number) => ChangeDayLimit;
  readonly weekMinutes: number;
}

const OPEN_DAY: ChangeDayLimit = { unavailable: false, noHard: false, minutes: Infinity };

export function weekdayLimit(day: number, limit: Partial<ChangeDayLimit>): ChangeLimits {
  return {
    day: (key) => ((weekdayForDateKey(key) || 7) === day ? { ...OPEN_DAY, ...limit } : OPEN_DAY),
    weekMinutes: Infinity,
  };
}

export function combinedLimits(all: readonly ChangeLimits[]): ChangeLimits {
  return {
    day: (key) =>
      all.reduce((day, limits) => {
        const other = limits.day(key);
        return {
          unavailable: day.unavailable || other.unavailable,
          noHard: day.noHard || other.noHard,
          minutes: Math.min(day.minutes, other.minutes),
        };
      }, OPEN_DAY),
    weekMinutes: Math.min(...all.map((limits) => limits.weekMinutes)),
  };
}

export function everyDayLimit(
  limit: Partial<ChangeDayLimit>,
  weekMinutes = Infinity,
): ChangeLimits {
  return { day: () => ({ ...OPEN_DAY, ...limit }), weekMinutes };
}

function allows(limit: ChangeDayLimit): boolean {
  return !limit.unavailable && !limit.noHard && limit.minutes >= FTP_TEST_MINUTES;
}

function datedMinutes(workouts: readonly Workout[]): number {
  return workouts.reduce((sum, workout) => sum + (workout.date === null ? 0 : workout.minutes), 0);
}

function weekMinutes(week: Week): number {
  return week.workouts.reduce((sum, workout) => sum + workout.minutes, 0);
}

function insertByDate(week: Week, workout: Workout): void {
  const index = week.workouts.findIndex(
    (other) => other.date === null || (workout.date !== null && other.date > workout.date),
  );
  week.workouts.splice(index === -1 ? week.workouts.length : index, 0, workout);
}

export type FtpTestRemoval = "race-window" | "weekly-hours" | "hard-week-done";

interface Move {
  readonly week: Week;
  readonly date: string;
  readonly traded: Workout | undefined;
  readonly dropped: Workout | undefined;
}

interface Search {
  readonly before: number;
  readonly weekly: boolean;
  readonly outright: boolean;
  readonly hardWeek: boolean;
}

export function keepFtpTestsFit(input: {
  readonly after: CreationDraft;
  readonly rules: PlanDayRules;
  readonly earlier: ChangeLimits;
  readonly limits: ChangeLimits;
  readonly todayDateKey: number;
  readonly completedWorkoutIds: ReadonlySet<string>;
}): ReadonlyMap<string, FtpTestRemoval> {
  const { after, earlier, todayDateKey, completedWorkoutIds } = input;
  const rules = creationLimitsOf(input.rules);
  const { availability } = rules;
  const limits = combinedLimits([earlier, input.limits]);
  const removals = new Map<string, FtpTestRemoval>();
  const live = (workout: Workout) =>
    !workout.pinned &&
    !completedWorkoutIds.has(workout.id) &&
    (workout.date === null || dateKeyFromText(workout.date) >= todayDateKey);
  const tradable = (workout: Workout) =>
    live(workout) && workout.kind !== "ftp-test" && workout.date !== null;
  const fixedMinutes = (week: Week) =>
    datedMinutes(week.workouts.filter((workout) => !tradable(workout)));
  const eventKey =
    after.goal.kind === "event" ? dateKeyFromText(after.goal.date) : Number.POSITIVE_INFINITY;
  const raceStart =
    after.goal.kind === "event" ? raceWindowStartKey(after.goal.date) : Number.POSITIVE_INFINITY;
  const weekBudget = Math.min(Math.floor(availability.weeklyHoursLimit * 60), earlier.weekMinutes);
  const fitsBefore = (workout: Workout, key: number) => {
    const day = rulesFor(rules, key);
    const limit = earlier.day(key);
    return (
      !day.unavailable &&
      !limit.unavailable &&
      workout.minutes <= Math.min(day.minutes, limit.minutes) &&
      (!isHardKind(workout.kind) || (day.hardReplacement === null && !limit.noHard))
    );
  };
  const testDay = (key: number, before: number): boolean => {
    const day = rulesFor(rules, key);
    return (
      key > todayDateKey &&
      key < before &&
      (availability.mode === "flexible" ||
        availability.usableWeekdays.includes(weekdayForDateKey(key) || 7)) &&
      !day.unavailable &&
      day.hardReplacement === null &&
      day.minutes >= FTP_TEST_MINUTES &&
      allows(limits.day(key))
    );
  };
  const roomFor = (move: Move, test: Workout, home: Week, { weekly }: Search) => {
    if (!weekly) return true;
    const { week, traded, dropped } = move;
    if (week === home) return fixedMinutes(week) <= limits.weekMinutes;
    const tradedMinutes = traded?.minutes ?? 0;
    return (
      fixedMinutes(week) + test.minutes <= limits.weekMinutes &&
      weekMinutes(week) - tradedMinutes - (dropped?.minutes ?? 0) + test.minutes <= weekBudget &&
      weekMinutes(home) - test.minutes + tradedMinutes <= weekBudget
    );
  };
  const moves = (
    week: Week,
    date: string,
    occupant: Workout | undefined,
    fromKey: number,
    outright: boolean,
  ): Move[] => {
    if (occupant !== undefined && !fitsBefore(occupant, fromKey))
      return outright ? [{ week, date, traded: undefined, dropped: occupant }] : [];
    const hard = nearestHard(
      week.workouts.filter((workout) => workout !== occupant),
      date,
      live,
    );
    return [
      { week, date, traded: occupant, dropped: undefined },
      ...(hard === undefined ? [] : [{ week, date, traded: occupant, dropped: hard }]),
    ];
  };
  const target = (test: Workout, fromKey: number, home: Week, search: Search): Move | null => {
    for (const week of after.weeks) {
      if (
        search.hardWeek &&
        week !== home &&
        week.workouts.some((workout) => isHardKind(workout.kind) && !live(workout))
      )
        continue;
      for (let offset = 0; offset < 7; offset++) {
        const key = addCivilDays(dateKeyFromText(week.start), offset);
        const date = civilText(key);
        const occupants = week.workouts.filter((other) => other !== test && other.date === date);
        const occupant = occupants[0];
        if (
          !testDay(key, search.before) ||
          occupants.length > 1 ||
          (occupant !== undefined && !tradable(occupant))
        )
          continue;
        const move = moves(week, date, occupant, fromKey, search.outright).find((candidate) =>
          roomFor(candidate, test, home, search),
        );
        if (move !== undefined) return move;
      }
    }
    return null;
  };
  for (const home of after.weeks) {
    for (const test of home.workouts) {
      const from = test.date;
      if (
        test.kind !== "ftp-test" ||
        from === null ||
        completedWorkoutIds.has(test.id) ||
        dateKeyFromText(from) < todayDateKey ||
        (allows(limits.day(dateKeyFromText(from))) && fixedMinutes(home) <= limits.weekMinutes)
      )
        continue;
      const fromKey = dateKeyFromText(from);
      const fit = (search: Search) => target(test, fromKey, home, search);
      const slot =
        fit({ before: raceStart, weekly: true, outright: false, hardWeek: true }) ??
        fit({ before: raceStart, weekly: true, outright: true, hardWeek: true });
      const reason: FtpTestRemoval | null =
        slot !== null
          ? null
          : fit({ before: eventKey, weekly: true, outright: true, hardWeek: true }) !== null
            ? "race-window"
            : fit({ before: eventKey, weekly: false, outright: true, hardWeek: true }) !== null
              ? "weekly-hours"
              : fit({ before: eventKey, weekly: false, outright: true, hardWeek: false }) !== null
                ? "hard-week-done"
                : null;
      if (reason !== null) removals.set(test.id, reason);
      home.workouts = home.workouts.filter((workout) => workout !== test);
      if (slot === null) continue;
      test.date = slot.date;
      insertByDate(slot.week, test);
      const { traded, dropped } = slot;
      slot.week.workouts = slot.week.workouts.filter(
        (workout) => workout !== traded && workout !== dropped,
      );
      if (traded !== undefined) {
        traded.date = from;
        insertByDate(home, traded);
      }
      if (dropped?.kind !== "hard")
        displaceNearestHard(slot.week.workouts, slot.date, live, (key) =>
          Math.min(rulesFor(rules, key).minutes, limits.day(key).minutes),
        );
    }
  }
  return removals;
}
