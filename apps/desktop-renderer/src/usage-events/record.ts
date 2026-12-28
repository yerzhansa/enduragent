import type { RendererUsageEvent, UsageEventRecorder } from "./types";

let bound: UsageEventRecorder | null = null;

export function bindUsageRecorder(recorder: UsageEventRecorder | null): void {
  bound = recorder;
}

export function recordUsage(event: RendererUsageEvent): void {
  bound?.record(event);
}
