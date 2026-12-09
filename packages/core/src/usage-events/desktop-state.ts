import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFileSync } from "../io/atomic-write-file-sync.js";
import type { UsageConsent } from "./client.js";
import type { UsageEventsGate } from "./gate.js";

export const DESKTOP_USAGE_EVENTS_STATE_FILE = "usage-events.json";

export interface DesktopUsageEventsState {
  readonly sharing: boolean;
}

export type DesktopUsageEventsStateRead =
  | { readonly kind: "missing"; readonly state: DesktopUsageEventsState }
  | { readonly kind: "stored"; readonly state: DesktopUsageEventsState }
  | { readonly kind: "unreadable"; readonly state: DesktopUsageEventsState };

export const NEW_INSTALL_USAGE_EVENTS_STATE: DesktopUsageEventsState = Object.freeze({
  sharing: true,
});

export const UNREADABLE_USAGE_EVENTS_STATE: DesktopUsageEventsState = Object.freeze({
  sharing: false,
});

function parseState(contents: string): DesktopUsageEventsState | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record).sort().join(",");
  const hasLegacyNoticeKey = keys === "noticeAcknowledged,schemaVersion,sharing";
  if (
    (!hasLegacyNoticeKey && keys !== "schemaVersion,sharing") ||
    record.schemaVersion !== 1 ||
    typeof record.sharing !== "boolean" ||
    (hasLegacyNoticeKey && typeof record.noticeAcknowledged !== "boolean")
  ) {
    return undefined;
  }
  return { sharing: record.sharing };
}

export function readDesktopUsageEventsState(homeRoot: string): DesktopUsageEventsStateRead {
  let contents: string;
  try {
    contents = readFileSync(join(homeRoot, DESKTOP_USAGE_EVENTS_STATE_FILE), "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? { kind: "missing", state: NEW_INSTALL_USAGE_EVENTS_STATE }
      : { kind: "unreadable", state: UNREADABLE_USAGE_EVENTS_STATE };
  }
  const state = parseState(contents);
  return state === undefined
    ? { kind: "unreadable", state: UNREADABLE_USAGE_EVENTS_STATE }
    : { kind: "stored", state };
}

export function writeDesktopUsageEventsState(
  homeRoot: string,
  state: DesktopUsageEventsState,
): void {
  mkdirSync(homeRoot, { recursive: true, mode: 0o700 });
  atomicWriteFileSync(
    join(homeRoot, DESKTOP_USAGE_EVENTS_STATE_FILE),
    `${JSON.stringify({
      schemaVersion: 1,
      sharing: state.sharing,
      noticeAcknowledged: true,
    })}\n`,
  );
}

export function desktopUsageConsent(
  gate: UsageEventsGate,
  state: DesktopUsageEventsState,
): UsageConsent {
  return gate.kind === "off" || !state.sharing ? "denied" : "granted";
}
