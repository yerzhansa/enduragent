import {
  PlanChangeModelSchema,
  PlanCreationDraftSchema,
  isCalendarPlanChangeIntent,
  type PlanChangeModel,
  type PlanCreationDraft,
} from "@enduragent/coach-contract";
import { canonicalJson } from "@enduragent/kernel/archive";
import type { PlanChangeRepository } from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { applyScheduleIntent } from "@enduragent/sport-cycling";
import { z } from "zod";
import { draftIdOf } from "./plan-change-materialize.js";

export function metadataChanged(before: PlanCreationDraft, after: PlanCreationDraft): boolean {
  return (
    before.ftp !== after.ftp ||
    canonicalJson(before.supportingEvents) !== canonicalJson(after.supportingEvents)
  );
}

export async function readCompletedWorkoutIds(
  store: SqlStore,
  planId: string,
): Promise<ReadonlySet<string>> {
  const rows = await store.all(
    `SELECT workout.structure_json FROM plan_workout workout
    WHERE workout.plan_id=? AND EXISTS (
      SELECT 1 FROM plan_workout_match match
      WHERE match.plan_workout_id=workout.id AND match.plan_id=workout.plan_id
        AND match.decision='confirmed'
    )`,
    [planId],
  );
  return new Set(
    rows.map((row) => draftIdOf({ structureJson: z.string().parse(row.structure_json) })),
  );
}

export async function projectPlanChanges(input: {
  repository: PlanChangeRepository;
  store: SqlStore;
  planId: string;
  todayDateKey: number;
}): Promise<PlanChangeModel[]> {
  const changes = await input.repository.listChanges(input.planId);
  if (!changes.some((change) => change.status === "applied"))
    return changes.map((change) => PlanChangeModelSchema.parse({ ...change, undo: null }));
  const context = await input.repository.readUndoContext(input.planId);
  const completedWorkoutIds = await readCompletedWorkoutIds(input.store, input.planId);
  return changes.map((change) => {
    let undo: PlanChangeModel["undo"] = null;
    if (change.status === "applied") {
      if (context === null) undo = { eligible: false, reason: "plan-changed" };
      else if (context.newestApplied?.changeId !== change.changeId)
        undo = { eligible: false, reason: "not-newest" };
      else if (PlanChangeModelSchema.shape.intent.parse(change.intent).kind === "inverse")
        undo = { eligible: false, reason: "inverse" };
      else if (isCalendarPlanChangeIntent(PlanChangeModelSchema.shape.intent.parse(change.intent)))
        undo = { eligible: false, reason: "athlete-change" };
      else if (
        change.resultRevisionNumber !== context.currentRevisionNumber ||
        context.previousSnapshotJson === null
      )
        undo = { eligible: false, reason: "plan-changed" };
      else {
        const draft = PlanCreationDraftSchema.parse(JSON.parse(context.snapshotJson));
        const restored = applyScheduleIntent({
          draft,
          previousDraft: PlanCreationDraftSchema.parse(JSON.parse(context.previousSnapshotJson)),
          intent: { kind: "inverse", changeId: change.changeId },
          completedWorkoutIds,
          todayDateKey: input.todayDateKey,
        });
        undo =
          restored.diff.length > 0 || metadataChanged(draft, restored.after)
            ? { eligible: true }
            : { eligible: false, reason: "nothing-to-restore" };
      }
    }
    return PlanChangeModelSchema.parse({ ...change, undo });
  });
}
