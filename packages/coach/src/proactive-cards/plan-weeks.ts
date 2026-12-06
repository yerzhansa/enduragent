import type {
  CoachCardDayWorkout,
  CoachCardWorkout,
  PlanCalendarOutcome,
  PlanCalendarWorkout,
} from "@enduragent/coach-contract";
import { syncCoversDay } from "@enduragent/engine/calendar";
import { addCivilDays, createPlanWorkoutMatchRepository } from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import type { CoachCards } from "../coach-timeline/cards.js";
import type { PlanCalendarEditDeps } from "../plan-calendar-edit.js";
import { isoOf, readPlanCalendar, type PlanCalendarRead } from "../plan-calendar-read.js";

const READ_BACK_DAYS = 10;

export interface PlanWeekDeps {
  readonly store: SqlStore & Pick<MigratorStore, "transaction">;
  readonly identity: PlanCalendarEditDeps["identity"];
  readonly cards: CoachCards;
  readonly todayDateKey: () => number;
  readonly dateKeyOfMs: (ms: number) => number;
  readonly logger?: { warn(event: string): void };
}

export type RunningPlan = NonNullable<PlanCalendarRead["plan"]>;

export interface PlanWeeksRead {
  readonly today: number;
  readonly plan: RunningPlan | null;
  readonly activities: PlanCalendarRead["activities"];
  syncCovers(dateKey: number): boolean;
}

export async function readPlanWeeks(deps: PlanWeekDeps): Promise<PlanWeeksRead> {
  const today = deps.todayDateKey();
  const read = await readPlanCalendar(
    {
      store: deps.store,
      identity: deps.identity,
      todayDateKey: today,
      calendarConnected: false,
      dateKeyOfMs: deps.dateKeyOfMs,
      athleteId: null,
      ...(deps.logger === undefined ? {} : { logger: deps.logger }),
    },
    { startDateKey: addCivilDays(today, -READ_BACK_DAYS), endDateKey: today },
  );
  const { lastSuccessfulSyncAtMs } = await createPlanWorkoutMatchRepository(
    deps.store,
  ).readSyncStatus();
  return {
    today,
    plan: read.plan,
    activities: read.activities,
    syncCovers: (dateKey) =>
      syncCoversDay(
        lastSuccessfulSyncAtMs === null
          ? { kind: "never" }
          : { kind: "started-on", dateKey: deps.dateKeyOfMs(lastSuccessfulSyncAtMs) },
        dateKey,
      ),
  };
}

const OUTCOME_COUNT = {
  "done-as-planned": "done",
  "done-differently": "done",
  race: "done",
  moved: "done",
  missed: "missed",
  planned: null,
  "not-synced-yet": null,
  "is-this-it": null,
  "removed-by-you": null,
} as const satisfies Record<PlanCalendarOutcome["kind"], "done" | "missed" | null>;

export function workoutCount(
  workouts: readonly PlanCalendarWorkout[],
): { readonly done: number; readonly counted: number } | null {
  const counts = workouts.map((workout) => OUTCOME_COUNT[workout.outcome.kind]);
  const done = counts.filter((count) => count === "done").length;
  const counted = done + counts.filter((count) => count === "missed").length;
  return counted === 0 ? null : { done, counted };
}

export function inDays(
  workouts: readonly PlanCalendarWorkout[],
  startDateKey: number,
  endDateKey: number,
): PlanCalendarWorkout[] {
  return workouts.filter(
    (workout) => workout.dateKey >= startDateKey && workout.dateKey <= endDateKey,
  );
}

export function longestFirst(left: PlanCalendarWorkout, right: PlanCalendarWorkout): number {
  return (right.durationS ?? -1) - (left.durationS ?? -1) || left.id.localeCompare(right.id);
}

export function cardWorkout(workout: PlanCalendarWorkout): CoachCardWorkout {
  return { planWorkoutId: workout.id, name: workout.name, durationS: workout.durationS };
}

export function dayWorkout(workout: PlanCalendarWorkout): CoachCardDayWorkout {
  return { localDay: isoOf(workout.dateKey), name: workout.name, durationS: workout.durationS };
}
