import type { UsageEventRecorder } from "../types";
import type { CoachCallObserver } from "./types";

function hasField(value: unknown, field: string, matches: (entry: unknown) => boolean): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    field in value &&
    matches((value as Readonly<Record<string, unknown>>)[field])
  );
}

export function createSettingsTap(recorder: UsageEventRecorder): CoachCallObserver {
  return (method, request, outcome) => {
    if (method !== "configureRuntime" || outcome.status !== "fulfilled") return;
    if (!hasField(request?.session, "timezone", (zone) => zone !== undefined)) return;
    if (outcome.result?.status !== "applied") return;
    if (!hasField(outcome.result.applied, "session", (applied) => applied === true)) return;
    recorder.record({ name: "setting_changed", properties: { setting: "timezone" } });
  };
}
