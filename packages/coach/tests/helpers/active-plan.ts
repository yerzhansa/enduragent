import { createPlanRepository, type PlanWorkoutRecord } from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";

export const ACTIVE_PLAN_ID = `${"0".repeat(25)}1`;
const STAMP = { deviceId: "active-plan-test", hlcPhysicalMs: 1, hlcCounter: 0 } as const;

export interface PlannedDay {
  readonly dateKey: number;
  readonly content?: unknown;
}

export function plannedWorkoutId(index: number): string {
  return `${"0".repeat(24)}${String(index + 10)}`;
}

export async function activatePlan(
  store: SqlStore & Pick<MigratorStore, "transaction">,
  startDateKey: number,
  days: readonly PlannedDay[],
): Promise<void> {
  const workouts = days.map(({ dateKey, content }, index): PlanWorkoutRecord => ({
    id: plannedWorkoutId(index),
    planId: ACTIVE_PLAN_ID,
    dateKey,
    sport: "cycling",
    name: `Synthetic workout ${String(index + 1)}`,
    durationS: 3_600,
    structureJson: content === undefined ? "{}" : JSON.stringify({ content, minutes: 60 }),
    origin: "coach",
    ...STAMP,
  }));
  await createPlanRepository(store).replace(
    {
      id: ACTIVE_PLAN_ID,
      originId: null,
      name: "Synthetic base block",
      primaryGoal: "Finish",
      startDateKey,
      targetDateKey: null,
      status: "active",
      kind: "short_race_preparation",
      totalWeeks: 4,
      weekStartDay: 1,
      structureJson: "{}",
      createdAtMs: 1,
      updatedAtMs: 1,
      ...STAMP,
    },
    workouts,
  );
  await store.run(
    `INSERT INTO planning_plan (plan_id,status,version,current_revision_number,activated_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
     VALUES (?,'active',1,1,1,1,?,1,0)`,
    [ACTIVE_PLAN_ID, STAMP.deviceId],
  );
}
