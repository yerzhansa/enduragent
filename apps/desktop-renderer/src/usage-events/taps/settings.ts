import type { UsageEventRecorder } from "../types";
import type { CoachCallObserver } from "./types";

export function createSettingsTap(_recorder: UsageEventRecorder): CoachCallObserver {
  return () => undefined;
}
