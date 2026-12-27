import type { useEnduragentStore } from "../../state/store";
import type { UsageEventRecorder } from "../types";

export function followCoachUsageEvents(
  _store: typeof useEnduragentStore,
  _recorder: UsageEventRecorder,
): () => void {
  return () => undefined;
}
