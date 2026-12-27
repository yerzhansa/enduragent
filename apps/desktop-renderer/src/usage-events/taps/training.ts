import type { UsageEventRecorder } from "../types";
import type { CoachCallObserver } from "./types";

export function createTrainingTap(_recorder: UsageEventRecorder): CoachCallObserver {
  return () => undefined;
}
