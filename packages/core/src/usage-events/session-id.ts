import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { USAGE_EVENT_SESSION_ID_PATTERN, type UsageEventSurface } from "@enduragent/coach-contract";
import { atomicWriteFileSync } from "../io/atomic-write-file-sync.js";

export const USAGE_SESSION_IDLE_MS = 30 * 60_000;
export const USAGE_SESSION_MAX_MS = 23 * 60 * 60_000;
export const USAGE_SESSION_TOUCH_MS = 60_000;

interface StoredSession {
  readonly id: string;
  readonly startedAt: number;
  readonly lastUsedAt: number;
}

export function usageSessionFile(surface: UsageEventSurface): string {
  return `usage-session-${surface}.json`;
}

export function newUsageSessionId(now: number, random: Uint8Array = randomBytes(10)): string {
  const time = Math.max(0, Math.trunc(now)).toString(16).padStart(12, "0").slice(-12);
  const hex = Array.from(random.slice(0, 10), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
  const variant = ((Number.parseInt(hex.slice(3, 4), 16) & 0x3) | 0x8).toString(16);
  return [
    time.slice(0, 8),
    time.slice(8, 12),
    `7${hex.slice(0, 3)}`,
    `${variant}${hex.slice(4, 7)}`,
    hex.slice(8, 20),
  ].join("-");
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function readStored(path: string): StoredSession | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const { id, startedAt, lastUsedAt } = parsed as Record<string, unknown>;
    return typeof id === "string" &&
      USAGE_EVENT_SESSION_ID_PATTERN.test(id) &&
      isTime(startedAt) &&
      isTime(lastUsedAt)
      ? { id, startedAt, lastUsedAt }
      : undefined;
  } catch {
    return undefined;
  }
}

function isLive(session: StoredSession, now: number): boolean {
  return (
    now >= session.lastUsedAt &&
    now - session.lastUsedAt < USAGE_SESSION_IDLE_MS &&
    now - session.startedAt < USAGE_SESSION_MAX_MS
  );
}

export function currentUsageSessionId(
  directory: string,
  surface: UsageEventSurface,
  now: number,
  createId: (now: number) => string = newUsageSessionId,
): string | undefined {
  const path = join(directory, usageSessionFile(surface));
  const stored = readStored(path);
  const live = stored !== undefined && isLive(stored, now);
  const session = live ? stored : { id: createId(now), startedAt: now, lastUsedAt: now };
  if (!USAGE_EVENT_SESSION_ID_PATTERN.test(session.id)) return undefined;
  if (live && now - stored.lastUsedAt < USAGE_SESSION_TOUCH_MS) return session.id;
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    atomicWriteFileSync(path, `${JSON.stringify({ ...session, lastUsedAt: now })}\n`);
  } catch {
    return live ? session.id : undefined;
  }
  return session.id;
}
