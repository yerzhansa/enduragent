import {
  PlanCreationDraftSchema,
  SupportingEventSchema,
  type PlanCalendarRaceRole,
} from "@enduragent/coach-contract";
import { isEventPlanWorkout } from "@enduragent/engine/calendar";
import { dateKeyFromText, type PlanWorkoutRecord } from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { z } from "zod";

export interface PlanRaces {
  readonly eventDateKey: number | null;
  readonly supporting: ReadonlyMap<string, Exclude<PlanCalendarRaceRole, "goal">>;
}

const NO_RACES: PlanRaces = { eventDateKey: null, supporting: new Map() };

const RacesSchema = z.object({
  goal: PlanCreationDraftSchema.shape.goal,
  supportingEvents: z.array(SupportingEventSchema).default([]),
});

const EventWorkoutSchema = z.object({ supportingEventId: z.string().min(1).optional() });

export async function readPlanRaces(store: SqlStore, planId: string): Promise<PlanRaces> {
  const row = await store.get(
    `SELECT revision.snapshot_json FROM planning_plan AS plan
JOIN plan_revision AS revision
  ON revision.plan_id = plan.plan_id AND revision.revision_number = plan.current_revision_number
WHERE plan.plan_id = ?`,
    [planId],
  );
  if (typeof row?.snapshot_json !== "string") return NO_RACES;
  const draft = RacesSchema.safeParse(JSON.parse(row.snapshot_json));
  if (!draft.success) return NO_RACES;
  const { goal, supportingEvents } = draft.data;
  return {
    eventDateKey: goal.kind === "event" ? dateKeyFromText(goal.date) : null,
    supporting: new Map(
      supportingEvents.map((event) => [
        event.id,
        event.role === "Important" ? "important" : "training",
      ]),
    ),
  };
}

export function raceRoleOf(
  workout: Pick<PlanWorkoutRecord, "structureJson">,
  races: PlanRaces,
): PlanCalendarRaceRole | null {
  if (!isEventPlanWorkout(workout)) return null;
  const parsed = EventWorkoutSchema.safeParse(JSON.parse(workout.structureJson));
  const supportingEventId = parsed.success ? parsed.data.supportingEventId : undefined;
  if (supportingEventId === undefined) return "goal";
  return races.supporting.get(supportingEventId) ?? "training";
}
