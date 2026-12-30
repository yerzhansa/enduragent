import { createPlanChangeEventSourceReader } from "../../../../packages/coach/src/plan-change-event-source-reader.js";
import type { PlanCreationBackend } from "./plan-creation-backend.js";

export interface SyncedRace {
  readonly id: number;
  readonly name: string;
  readonly start_date_local: string;
  readonly category: "RACE_A" | "RACE_B" | "RACE_C";
}

export function syncRaces(backend: PlanCreationBackend, races: readonly SyncedRace[]): void {
  const reader = createPlanChangeEventSourceReader({
    calendarConnected: () => true,
    readLatest: () => ({ planned_workouts: [...races] }),
  });
  backend.readSyncedEventCandidates = () => reader.read();
}
