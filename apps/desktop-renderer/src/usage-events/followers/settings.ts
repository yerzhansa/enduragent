import type { useEnduragentStore } from "../../state/store";
import type { UsageEventRecorder } from "../types";

export function followSettingsUsageEvents(
  _store: typeof useEnduragentStore,
  _recorder: UsageEventRecorder,
): () => void {
  return () => undefined;
}
