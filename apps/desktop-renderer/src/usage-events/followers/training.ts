import type { useEnduragentStore } from "../../state/store";
import type { UsageEventRecorder } from "../types";

export function followTrainingUsageEvents(
  _store: typeof useEnduragentStore,
  _recorder: UsageEventRecorder,
): () => void {
  return () => undefined;
}
