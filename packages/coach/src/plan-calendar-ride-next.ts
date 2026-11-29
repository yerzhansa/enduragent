import type { PlanCalendarRide, PlanCalendarRideWorkout } from "@enduragent/coach-contract";
import { readIcuCopies, storedIcuCopy, type IcuCopy } from "@enduragent/engine/calendar";
import { createPlanCalendarMirrorRepository } from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import { loadRidePlan, type PlanSpan } from "./plan-calendar-ride-plans.js";

function showsOnItsDay(copy: IcuCopy): boolean {
  return copy.kind !== "removed-by-you" && copy.kind !== "kept-as-yours";
}

export async function readNextWorkout(
  store: SqlStore & Pick<MigratorStore, "transaction">,
  spans: readonly PlanSpan[],
  rides: readonly PlanCalendarRide[],
  todayDateKey: number,
): Promise<PlanCalendarRideWorkout | null> {
  const active = spans.find((span) => span.status === "active");
  const context = active === undefined ? null : await loadRidePlan(store, active);
  if (context === null) return null;
  const copies = await readIcuCopies(createPlanCalendarMirrorRepository(store), context.plan.id);
  const taken = new Set([
    ...context.confirmedBy.keys(),
    ...rides.flatMap((ride) => (ride.match.kind === "none" ? [] : [ride.match.planWorkoutId])),
  ]);
  const next = [...context.workouts.values()]
    .filter(
      (workout) =>
        workout.dateKey >= todayDateKey &&
        !taken.has(workout.id) &&
        showsOnItsDay(storedIcuCopy(copies.get(workout.id))),
    )
    .sort((left, right) => left.dateKey - right.dateKey || left.id.localeCompare(right.id))[0];
  return next === undefined
    ? null
    : {
        planWorkoutId: next.id,
        name: next.name,
        dateKey: next.dateKey,
        durationS: next.durationS,
      };
}
