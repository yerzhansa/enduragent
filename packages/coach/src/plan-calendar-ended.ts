import type { PlanCalendarEndedPlan, PlanCalendarKeptWorkout } from "@enduragent/coach-contract";
import { storedIcuCopy } from "@enduragent/engine/calendar";
import {
  createPlanCalendarMirrorRepository,
  createPlanReconciliationRepository,
  type PlanIcuCopyRecord,
} from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import { createLegacyPlanRepository } from "@enduragent/kernel-node/planning";

const NAME_LIMIT = 512;
const KEPT_LIMIT = 500;
const COUNT_LIMIT = 1_000;
const SECONDS_LIMIT = 31_536_000;

type EndedStore = SqlStore & Pick<MigratorStore, "transaction">;

async function latestEndedPlanId(store: EndedStore): Promise<string | null> {
  const closed = await store.get(
    `SELECT plan_id, close_reason FROM planning_plan
    WHERE status='closed' ORDER BY closed_at_ms DESC, plan_id DESC LIMIT 1`,
  );
  return typeof closed?.plan_id === "string" && closed.close_reason === "stopped"
    ? closed.plan_id
    : null;
}

function keptWorkout(
  record: PlanIcuCopyRecord,
  planned: { readonly name: string; readonly durationS: number | null } | undefined,
): PlanCalendarKeptWorkout | null {
  const copy = storedIcuCopy(record);
  if (copy.kind !== "kept-as-yours" || copy.lastSeen === undefined) return null;
  const name = (copy.lastSeen.name ?? "").trim() || (planned?.name ?? "").trim();
  if (name.length === 0) return null;
  const durationS = copy.lastSeen.durationS ?? planned?.durationS ?? null;
  return {
    planWorkoutId: record.planWorkoutId,
    dateKey: copy.lastSeen.dateKey,
    name: name.slice(0, NAME_LIMIT),
    durationS: durationS !== null && durationS <= SECONDS_LIMIT ? durationS : null,
  };
}

export async function readEndedPlan(
  store: EndedStore,
  range: { readonly startDateKey: number; readonly endDateKey: number },
): Promise<PlanCalendarEndedPlan | null> {
  const planId = await latestEndedPlanId(store);
  if (planId === null) return null;
  const cleanup = await createPlanReconciliationRepository(store).readLatestJob(planId, "cleanup");
  if (cleanup === undefined) return null;
  if (cleanup.status !== "verified") return { summary: null, kept: [] };
  const { removedWorkouts, keptWorkouts } = cleanup;
  if (removedWorkouts === null || keptWorkouts === null) return null;
  const planned = new Map(
    (await createLegacyPlanRepository(store).readWorkouts(planId)).map((workout) => [
      workout.id,
      workout,
    ]),
  );
  const kept = (await createPlanCalendarMirrorRepository(store).readCopies(planId))
    .map((record) => keptWorkout(record, planned.get(record.planWorkoutId)))
    .filter(
      (workout): workout is PlanCalendarKeptWorkout =>
        workout !== null &&
        workout.dateKey >= range.startDateKey &&
        workout.dateKey <= range.endDateKey,
    )
    .sort(
      (left, right) =>
        left.dateKey - right.dateKey || left.planWorkoutId.localeCompare(right.planWorkoutId),
    );
  return {
    summary: {
      removed: Math.min(removedWorkouts, COUNT_LIMIT),
      kept: Math.min(keptWorkouts, COUNT_LIMIT),
    },
    kept: kept.slice(0, KEPT_LIMIT),
  };
}
