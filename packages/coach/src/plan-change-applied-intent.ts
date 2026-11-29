import { PlanChangeModelSchema, type StoredPlanChangeIntent } from "@enduragent/coach-contract";
import { PlanChangeEnvelopeSchema } from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { z } from "zod";

export async function readAppliedIntent(
  store: SqlStore,
  planId: string,
  changeId: string,
): Promise<StoredPlanChangeIntent | null> {
  const original = await store.get(
    "SELECT diff_json FROM plan_change WHERE id=? AND plan_id=? AND status='applied'",
    [changeId, planId],
  );
  if (original === undefined) return null;
  const envelope = PlanChangeEnvelopeSchema.parse(JSON.parse(z.string().parse(original.diff_json)));
  return PlanChangeModelSchema.shape.intent.parse(envelope.intent);
}

export async function readStandingIntents(
  store: SqlStore,
  planId: string,
): Promise<StoredPlanChangeIntent[]> {
  const rows = await store.all(
    "SELECT id,diff_json FROM plan_change WHERE plan_id=? AND status='applied' ORDER BY result_revision_number",
    [planId],
  );
  const applied = rows.map((row) => ({
    changeId: z.string().parse(row.id),
    intent: PlanChangeModelSchema.shape.intent.parse(
      PlanChangeEnvelopeSchema.parse(JSON.parse(z.string().parse(row.diff_json))).intent,
    ),
  }));
  const undone = new Set(
    applied.flatMap(({ intent }) => (intent.kind === "inverse" ? [intent.changeId] : [])),
  );
  return applied
    .filter(({ changeId, intent }) => intent.kind !== "inverse" && !undone.has(changeId))
    .map(({ intent }) => intent);
}
