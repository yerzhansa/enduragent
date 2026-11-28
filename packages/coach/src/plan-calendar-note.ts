import type { PlanCalendarRpcResult } from "@enduragent/coach-contract";
import {
  createPlanWorkoutMatchRepository,
  createPlanWorkoutNoteRepository,
} from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import { z } from "zod";

const WorkoutRowSchema = z.object({ date_key: z.number().int() });

export function noteEditable(input: {
  readonly dateKey: number;
  readonly todayDateKey: number;
  readonly matches: readonly { readonly decision: string }[];
}): boolean {
  return (
    input.dateKey >= input.todayDateKey &&
    !input.matches.some((match) => match.decision === "confirmed")
  );
}

export async function saveWorkoutNote(
  deps: {
    readonly store: SqlStore & Pick<MigratorStore, "transaction">;
    readonly todayDateKey: () => number;
    readonly now: () => number;
  },
  request: { readonly planId: string; readonly planWorkoutId: string; readonly note: string },
): Promise<PlanCalendarRpcResult> {
  return deps.store.transaction(async () => {
    const active = await deps.store.get(
      "SELECT plan_id FROM planning_plan WHERE plan_id=? AND status='active'",
      [request.planId],
    );
    if (active === undefined) return { status: "refused", reason: "no-active-plan" } as const;
    const row = await deps.store.get("SELECT date_key FROM plan_workout WHERE id=? AND plan_id=?", [
      request.planWorkoutId,
      request.planId,
    ]);
    const editable =
      row !== undefined &&
      noteEditable({
        dateKey: WorkoutRowSchema.parse(row).date_key,
        todayDateKey: deps.todayDateKey(),
        matches: await createPlanWorkoutMatchRepository(deps.store).readForWorkout(
          request.planWorkoutId,
        ),
      });
    if (!editable) return { status: "refused", reason: "note-read-only" } as const;
    const text = request.note.trim();
    const note = text.length === 0 ? null : { text, savedAtMs: deps.now() };
    await createPlanWorkoutNoteRepository(deps.store).save(request.planWorkoutId, note);
    return { status: "workout-note", planWorkoutId: request.planWorkoutId, note } as const;
  });
}
