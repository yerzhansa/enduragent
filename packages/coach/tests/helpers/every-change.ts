import type {
  ListPlansResult,
  PlanChangeModel,
  ReadPlanChangeParams,
  ReadPlanChangeResult,
} from "@enduragent/coach-contract";

interface PlanReads {
  "plan.list"(request: Record<string, never>): Promise<ListPlansResult>;
  "plan_change.read"(request: ReadPlanChangeParams): Promise<ReadPlanChangeResult>;
}

/** plan.list with each decided change read in full, the way a test needs to look at it. */
export async function listWithEveryChange(
  reads: PlanReads,
): Promise<ListPlansResult & { readonly changes: readonly PlanChangeModel[] }> {
  const list = await reads["plan.list"]({});
  const decided = await Promise.all(
    list.decided.map(async ({ changeId }) => {
      const read = await reads["plan_change.read"]({ changeId });
      if (read.status !== "found") throw new Error(`plan_change.read lost ${changeId}`);
      return read.change;
    }),
  );
  return { ...list, changes: [...decided, ...list.changes] };
}
