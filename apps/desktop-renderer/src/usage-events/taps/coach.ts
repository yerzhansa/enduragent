import type { UsageEventRecorder } from "../types";
import type { CoachCallFields, CoachCallObserver } from "./types";

function fields(value: unknown): CoachCallFields | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as CoachCallFields)
    : undefined;
}

export function createCoachTap(recorder: UsageEventRecorder): CoachCallObserver {
  const undoing = new Set<unknown>();

  const remember = (changes: readonly unknown[]): void => {
    for (const change of changes) {
      const model = fields(change);
      if (fields(model?.intent)?.kind === "inverse") undoing.add(model?.changeId);
    }
  };

  const applied = (changeId: unknown): void => {
    if (undoing.delete(changeId)) recorder.record({ name: "plan_change_undone" });
  };

  return (method, request, outcome) => {
    if (outcome.status === "rejected") return;
    const { result } = outcome;
    switch (method) {
      case "chat.act": {
        const decision = fields(request?.action)?.kind;
        if (result?.status === "accepted" && (decision === "retry" || decision === "discard"))
          recorder.record({ name: "reply_retry_decided", properties: { decision } });
        return;
      }
      case "plan.list":
        if (Array.isArray(result?.changes)) remember(result.changes);
        return;
      case "plan_change.preview":
        if (result?.status === "previewed") remember([result.change]);
        return;
      case "plan_change.apply":
        if (result?.status === "applied") applied(result.changeId);
        return;
      case "plan.calendar":
        if (request?.action === "approve-change" && result?.status === "change-approved")
          applied(request.changeId);
        return;
    }
  };
}
