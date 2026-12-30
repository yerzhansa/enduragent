import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  isSendableAppVersion,
  type UsageEvent,
  type UsageEventProperties,
  type UsageEventSurface,
} from "@enduragent/coach-contract";
import { atomicWriteFileSync } from "../io/atomic-write-file-sync.js";

export type AppUpdateHow = UsageEventProperties<"app_updated">["how"];
export type PendingAppUpdateHow = Extract<AppUpdateHow, "restart-button" | "on-quit">;

type PendingAppUpdate =
  | { readonly toVersion: string; readonly how: PendingAppUpdateHow }
  | { readonly toVersion?: undefined; readonly how: "restart-button" };

interface StoredAppVersion {
  readonly version: string;
  readonly pending?: PendingAppUpdate;
}

function isNewerVersion(candidate: string, than: string): boolean {
  const parts = (version: string): readonly [number[], boolean] => {
    const [core = "", ...prerelease] = version.split("-");
    return [core.split(".").map(Number), prerelease.length === 0];
  };
  const [candidateCore, candidateIsRelease] = parts(candidate);
  const [thanCore, thanIsRelease] = parts(than);
  for (let index = 0; index < 3; index += 1) {
    const difference = (candidateCore[index] ?? 0) - (thanCore[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return candidateIsRelease && !thanIsRelease;
}

export function usageLastVersionFile(surface: UsageEventSurface): string {
  return `usage-last-version-${surface}.json`;
}

function parsePending(value: unknown): PendingAppUpdate | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { toVersion, how } = value as Record<string, unknown>;
  if (toVersion === undefined) return how === "restart-button" ? { how } : undefined;
  return isSendableAppVersion(toVersion) && (how === "restart-button" || how === "on-quit")
    ? { toVersion, how }
    : undefined;
}

function readStored(path: string): StoredAppVersion | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const { version, pending } = parsed as Record<string, unknown>;
    if (!isSendableAppVersion(version)) return undefined;
    const parsedPending = parsePending(pending);
    return parsedPending === undefined ? { version } : { version, pending: parsedPending };
  } catch {
    return undefined;
  }
}

function writeStored(directory: string, path: string, stored: StoredAppVersion): void {
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    atomicWriteFileSync(path, `${JSON.stringify(stored)}\n`);
  } catch {
    return;
  }
}

export interface AppUpdateTracker {
  eventsAtStart(): readonly UsageEvent[];
  expect(toVersion: string | undefined, how: PendingAppUpdateHow): void;
  forget(): void;
}

export function createAppUpdateTracker(input: {
  readonly directory: string;
  readonly surface: UsageEventSurface;
  readonly appVersion: string;
  readonly unmarkedHow?: Extract<AppUpdateHow, "store" | "other">;
}): AppUpdateTracker {
  const path = join(input.directory, usageLastVersionFile(input.surface));
  const current = input.appVersion;
  return {
    eventsAtStart() {
      if (!isSendableAppVersion(current)) return [];
      const stored = readStored(path);
      if (stored?.version !== current || stored.pending !== undefined) {
        writeStored(input.directory, path, { version: current });
      }
      if (stored === undefined) return [];
      if (stored.version === current) {
        return stored.pending?.how === "restart-button" && stored.pending.toVersion !== current
          ? [{ name: "update_failed", properties: { stage: "install", outcome: "failed" } }]
          : [];
      }
      if (!isNewerVersion(current, stored.version)) return [];
      const { pending } = stored;
      const how =
        pending !== undefined && (pending.toVersion ?? current) === current
          ? pending.how
          : (input.unmarkedHow ?? "other");
      return [{ name: "app_updated", properties: { from_version: stored.version, how } }];
    },
    expect(toVersion, how) {
      const pending = parsePending({ toVersion, how });
      if (!isSendableAppVersion(current) || pending === undefined) return;
      const stored = readStored(path);
      if (stored?.pending?.how === "restart-button" && stored.pending.toVersion === toVersion) {
        return;
      }
      writeStored(input.directory, path, { version: current, pending });
    },
    forget() {
      const stored = readStored(path);
      if (stored?.pending === undefined) return;
      writeStored(input.directory, path, { version: stored.version });
    },
  };
}
