import type { UsageEventRecorder } from "../types";
import type { CoachCallFields, CoachCallObserver } from "./types";

function fields(value: unknown): CoachCallFields | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as CoachCallFields)
    : undefined;
}

export function createCoachTap(recorder: UsageEventRecorder): CoachCallObserver {
  return (method, request, outcome) => {
    if (outcome.status === "rejected") return;
    if (method !== "chat.act" || outcome.result?.status !== "accepted") return;
    const decision = fields(request?.action)?.kind;
    if (decision === "retry" || decision === "discard")
      recorder.record({ name: "reply_retry_decided", properties: { decision } });
  };
}
