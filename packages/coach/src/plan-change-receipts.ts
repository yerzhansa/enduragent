import type { PlanChangeReceipt } from "@enduragent/coach-contract";
import { dayStartInTZ } from "@enduragent/engine/sport";
import { addCivilDays, dateKeyFromText } from "@enduragent/kernel/planning";
import type { ListedPlanChange } from "./plan-change-read.js";
import { civilOf } from "./plan-change-today.js";

function dayAfter(date: string): string {
  return civilOf(addCivilDays(dateKeyFromText(date), 1));
}

function receiptOf(
  change: ListedPlanChange,
  changes: readonly ListedPlanChange[],
  context: { readonly todayDateKey: number; readonly timezone: string },
): PlanChangeReceipt | null {
  if (change.status !== "applied") return null;
  const { intent } = change;
  switch (intent.kind) {
    case "life-happened": {
      if (intent.rule.kind === "original")
        return { kind: "life-happened-undone", date: intent.date };
      const after = change.diff.find(({ workoutId }) => workoutId === intent.workoutId)?.after;
      return {
        kind: "life-happened",
        date: intent.date,
        result:
          after == null
            ? { kind: "rest" }
            : after.date === null
              ? { kind: "pool" }
              : { kind: "ride", minutes: after.minutes },
      };
    }
    case "no-hard-training": {
      const stopped = changes.some(
        ({ status, intent: other }) =>
          status === "applied" &&
          (other.kind === "inverse" || other.kind === "end-no-hard-training") &&
          other.changeId === change.changeId,
      );
      const hardFrom = dayAfter(intent.end);
      return {
        kind: "keep-easy",
        end: intent.end,
        ended:
          stopped || context.todayDateKey <= dateKeyFromText(intent.end)
            ? null
            : { atMs: dayStartInTZ(hardFrom, context.timezone), hardFrom },
      };
    }
    case "end-no-hard-training":
      return { kind: "feel-better", hardFrom: dayAfter(intent.end) };
    default:
      return null;
  }
}

export function withReceipts(
  changes: readonly ListedPlanChange[],
  context: { readonly todayDateKey: number; readonly timezone: string },
): ListedPlanChange[] {
  return changes.map((change) => {
    const receipt = receiptOf(change, changes, context);
    return receipt === null ? change : { ...change, receipt };
  });
}
