import { z } from "zod";
import type { SqlStore } from "../store/ports.js";

const NoteRowSchema = z.object({
  plan_workout_id: z.string().min(1),
  text: z.string().min(1).max(500),
  saved_at_ms: z.number().int().nonnegative(),
});

export interface PlanWorkoutNote {
  readonly text: string;
  readonly savedAtMs: number;
}

export interface PlanWorkoutNoteRepository {
  read(planWorkoutId: string): Promise<PlanWorkoutNote | undefined>;
  readForPlan(planId: string): Promise<ReadonlyMap<string, PlanWorkoutNote>>;
  save(planWorkoutId: string, note: PlanWorkoutNote | null): Promise<void>;
}

type NoteStore = Pick<SqlStore, "run" | "all" | "get">;

export function createPlanWorkoutNoteRepository(store: NoteStore): PlanWorkoutNoteRepository {
  return {
    async read(planWorkoutId) {
      const row = await store.get(
        "SELECT plan_workout_id,text,saved_at_ms FROM plan_workout_note WHERE plan_workout_id=?",
        [planWorkoutId],
      );
      if (row === undefined) return undefined;
      const parsed = NoteRowSchema.parse(row);
      return { text: parsed.text, savedAtMs: parsed.saved_at_ms };
    },
    async readForPlan(planId) {
      const rows = await store.all(
        `SELECT note.plan_workout_id,note.text,note.saved_at_ms FROM plan_workout_note note
JOIN plan_workout workout ON workout.id=note.plan_workout_id
WHERE workout.plan_id=? ORDER BY workout.date_key,workout.id`,
        [planId],
      );
      return new Map(
        rows.map((row) => {
          const parsed = NoteRowSchema.parse(row);
          return [parsed.plan_workout_id, { text: parsed.text, savedAtMs: parsed.saved_at_ms }];
        }),
      );
    },
    async save(planWorkoutId, note) {
      if (note === null) {
        await store.run("DELETE FROM plan_workout_note WHERE plan_workout_id=?", [planWorkoutId]);
        return;
      }
      await store.run(
        `INSERT INTO plan_workout_note (plan_workout_id,text,saved_at_ms) VALUES (?,?,?)
ON CONFLICT(plan_workout_id) DO UPDATE SET text=excluded.text,saved_at_ms=excluded.saved_at_ms`,
        [planWorkoutId, note.text, note.savedAtMs],
      );
    },
  };
}

export async function deletePlanWorkoutNotesInWindow(
  store: Pick<SqlStore, "run">,
  window: { readonly planId: string; readonly startDateKey: number; readonly endDateKey: number },
): Promise<void> {
  await store.run(
    `DELETE FROM plan_workout_note WHERE plan_workout_id IN (
SELECT id FROM plan_workout WHERE plan_id=? AND date_key BETWEEN ? AND ?)`,
    [window.planId, window.startDateKey, window.endDateKey],
  );
}
