import type { PlanChangeModel, PlanChangeWorkout } from "@enduragent/coach-contract";
import { daysBetween } from "../calendar/dates";
import { dateKeyOfLocalDay, type RunningPlan } from "./timeline-dividers";

export interface CompactWorkoutChange {
  readonly name: string;
  readonly dateKey: number;
  readonly beforeMinutes: number;
  readonly afterMinutes: number;
}

const FULL_CARD_INTENTS: ReadonlySet<PlanChangeModel["intent"]["kind"]> = new Set([
  "ftp",
  "supporting-event",
  "inverse",
]);

function sameWorkoutDay(before: PlanChangeWorkout, after: PlanChangeWorkout): number | null {
  if (before.date === null || before.date !== after.date) return null;
  if (before.kind === "event" || before.kind !== after.kind || before.name !== after.name)
    return null;
  return dateKeyOfLocalDay(before.date);
}

export function compactWorkoutChange(change: PlanChangeModel): CompactWorkoutChange | null {
  if (change.diff.length !== 1 || FULL_CARD_INTENTS.has(change.intent.kind)) return null;
  const row = change.diff[0];
  if (row === undefined || row.keptEdit !== undefined) return null;
  if (row.before === null || row.after === null) return null;
  const dateKey = sameWorkoutDay(row.before, row.after);
  if (dateKey === null) return null;
  return {
    name: row.after.name,
    dateKey,
    beforeMinutes: row.before.minutes,
    afterMinutes: row.after.minutes,
  };
}

function trainingWeekIndex(plan: RunningPlan, dateKey: number): number | null {
  const offset = daysBetween(plan.startDateKey, dateKey);
  if (offset < 0) return null;
  const index = Math.floor(offset / 7) + 1;
  return index > plan.totalWeeks ? null : index;
}

export function inThisTrainingWeekOrNext(
  plan: RunningPlan | null,
  todayDateKey: number,
  dateKey: number,
): boolean {
  if (plan === null) return false;
  const current =
    daysBetween(plan.startDateKey, todayDateKey) < 0 ? 1 : trainingWeekIndex(plan, todayDateKey);
  const week = trainingWeekIndex(plan, dateKey);
  if (current === null || week === null) return false;
  return week === current || week === current + 1;
}
