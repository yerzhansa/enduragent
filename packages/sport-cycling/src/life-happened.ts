import { addCivilDays, dateKeyFromText } from "@enduragent/kernel/planning";
import { digest, type CreationDraft } from "./creation-draft-builder.js";
import { civilText } from "./creation-week-sessions.js";
import { changeResult } from "./plan-change.js";
import { workoutContent } from "./workout-steps.js";

type Workout = CreationDraft["weeks"][number]["workouts"][number];
type Week = CreationDraft["weeks"][number];

export const LIFE_HAPPENED_SHORT_MINUTES = 45;
export const KEEP_EASY_DAYS = 7;

export type TodayChange =
  | { readonly kind: "date-duration"; readonly minutes: number }
  | { readonly kind: "time-off" }
  | { readonly kind: "original" };

export interface KeepEasyDiffRow {
  readonly workoutId: string;
  readonly before: Workout | null;
  readonly after: Workout | null;
}

export function shortensToday(original: Pick<Workout, "kind" | "minutes">): boolean {
  return original.kind !== "ftp-test" && original.minutes > LIFE_HAPPENED_SHORT_MINUTES;
}

export function keepEasyWindow(todayDateKey: number): { start: string; end: string } {
  const start = addCivilDays(todayDateKey, 1);
  return { start: civilText(start), end: civilText(addCivilDays(start, KEEP_EASY_DAYS - 1)) };
}

export function keepEasyWindowValid(
  window: { readonly start: string; readonly end: string },
  todayDateKey: number,
): boolean {
  const start = dateKeyFromText(window.start);
  const end = dateKeyFromText(window.end);
  return start > todayDateKey && start <= end && end <= addCivilDays(start, KEEP_EASY_DAYS - 1);
}

function todayVersion(
  draft: CreationDraft,
  original: Workout,
  change: TodayChange,
): Workout | null {
  switch (change.kind) {
    case "original":
      return structuredClone(original);
    case "date-duration": {
      const { content: _steps, ...rest } = original;
      const content = workoutContent(original.kind, change.minutes);
      return { ...rest, minutes: change.minutes, ...(content === undefined ? {} : { content }) };
    }
    case "time-off":
      return draft.mode === "flexible"
        ? { ...structuredClone(original), date: null, pinned: false }
        : null;
  }
}

function weekOf(draft: CreationDraft, date: string): Week | undefined {
  return draft.weeks.find((week) => week.start <= date && date <= week.end);
}

function place(week: Week, workout: Workout): void {
  const index = week.workouts.findIndex(
    (other) => other.date === null || (workout.date !== null && other.date > workout.date),
  );
  week.workouts.splice(index === -1 ? week.workouts.length : index, 0, workout);
}

function replaceWorkout(draft: CreationDraft, workout: Workout | null, id: string, date: string) {
  for (const week of draft.weeks) {
    const index = week.workouts.findIndex((candidate) => candidate.id === id);
    if (index === -1) continue;
    if (workout === null) week.workouts.splice(index, 1);
    else week.workouts[index] = workout;
    return true;
  }
  const week = weekOf(draft, date);
  if (workout === null || week === undefined) return workout === null;
  place(week, workout);
  return true;
}

export function applyTodayChange<Draft extends CreationDraft>(input: {
  readonly draft: Draft;
  readonly original: Workout;
  readonly change: TodayChange;
  readonly todayDateKey: number;
}) {
  const after = structuredClone(input.draft);
  const today = civilText(input.todayDateKey);
  const next = todayVersion(input.draft, input.original, input.change);
  if (!replaceWorkout(after, next, input.original.id, today))
    throw new Error("Today is outside this Plan.");
  return changeResult(input.draft, after);
}

export function restoreAfterKeepEasy<Draft extends CreationDraft>(input: {
  readonly draft: Draft;
  readonly keepEasy: readonly KeepEasyDiffRow[];
  readonly end: string;
  readonly completedWorkoutIds: ReadonlySet<string>;
}) {
  const after = structuredClone(input.draft);
  const current = new Map(
    input.draft.weeks.flatMap((week) => week.workouts).map((workout) => [workout.id, workout]),
  );
  const later = (workout: Workout | null) => workout?.date != null && workout.date > input.end;
  for (const row of input.keepEasy) {
    if (row.before === null || !later(row.before) || input.completedWorkoutIds.has(row.workoutId))
      continue;
    const now = current.get(row.workoutId) ?? null;
    const untouched =
      row.after === null ? now === null : now !== null && digest(now) === digest(row.after);
    if (!untouched || (row.after !== null && !later(row.after))) continue;
    replaceWorkout(after, null, row.workoutId, input.end);
    replaceWorkout(after, structuredClone(row.before), row.workoutId, row.before.date ?? input.end);
  }
  return changeResult(input.draft, after);
}
