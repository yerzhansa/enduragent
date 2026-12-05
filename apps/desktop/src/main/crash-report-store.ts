import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { parseCrashReport, safeAppVersion, type CrashReport } from "./crash-report.js";

export const CRASH_REPORT_DIRECTORY_NAME = "crash-reports";
export const CRASH_REPORT_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
export const CRASH_REPORT_STORE_LIMIT = 20;

const REPORT_FILE = /^[0-9a-f-]{36}\.json$/u;
const SESSION_FILE = "session.json";

export interface SavedCrashReport {
  readonly id: string;
  readonly savedAt: number;
  readonly report: CrashReport;
}

export interface CrashReportSession {
  readonly startedAt: number;
  readonly appVersion: string;
}

export interface CrashReportStore {
  save(report: CrashReport, savedAt?: number): boolean;
  list(): readonly SavedCrashReport[];
  remove(ids: readonly string[]): void;
  beginSession(appVersion: string): CrashReportSession | undefined;
  endSession(): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deleteFile(path: string): boolean {
  try {
    rmSync(path, { force: true });
    return true;
  } catch {
    return false;
  }
}

function writePrivateFile(root: string, name: string, contents: string): boolean {
  const temporary = join(root, `.${name}.${randomUUID()}.tmp`);
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    writeFileSync(temporary, contents, { mode: 0o600 });
    renameSync(temporary, join(root, name));
    return true;
  } catch {
    deleteFile(temporary);
    return false;
  }
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

function parseSession(value: unknown): CrashReportSession | undefined {
  if (
    !isRecord(value) ||
    typeof value.startedAt !== "number" ||
    !Number.isSafeInteger(value.startedAt) ||
    typeof value.appVersion !== "string"
  ) {
    return undefined;
  }
  return { startedAt: value.startedAt, appVersion: safeAppVersion(value.appVersion) };
}

function modifiedAt(path: string): number | undefined {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return undefined;
  }
}

export function createCrashReportStore(input: {
  readonly root: string;
  readonly now?: () => number;
  readonly createId?: () => string;
}): CrashReportStore {
  const now = input.now ?? Date.now;
  const createId = input.createId ?? randomUUID;

  const remove = (ids: readonly string[]): void => {
    for (const id of ids) {
      if (REPORT_FILE.test(`${id}.json`)) deleteFile(join(input.root, `${id}.json`));
    }
  };

  const list = (): readonly SavedCrashReport[] => {
    let names: string[];
    try {
      names = readdirSync(input.root);
    } catch {
      return [];
    }
    const saved: SavedCrashReport[] = [];
    const stale: string[] = [];
    const current = now();
    for (const name of names) {
      if (!REPORT_FILE.test(name)) continue;
      const id = name.slice(0, -".json".length);
      const parsed = readJson(join(input.root, name));
      const savedAt = isRecord(parsed) ? parsed.savedAt : undefined;
      const report =
        isRecord(parsed) && parsed.schemaVersion === 1
          ? parseCrashReport(parsed.report)
          : undefined;
      if (
        report === undefined ||
        typeof savedAt !== "number" ||
        !Number.isSafeInteger(savedAt) ||
        savedAt > current + 60_000 ||
        current - savedAt >= CRASH_REPORT_TTL_MS
      ) {
        stale.push(id);
        continue;
      }
      saved.push({ id, savedAt, report });
    }
    saved.sort((left, right) => left.savedAt - right.savedAt || left.id.localeCompare(right.id));
    const overflow = saved.length - CRASH_REPORT_STORE_LIMIT;
    if (overflow > 0) stale.push(...saved.splice(0, overflow).map((entry) => entry.id));
    remove(stale);
    return saved;
  };

  return {
    save(report, savedAt = now()) {
      return writePrivateFile(
        input.root,
        `${createId().toLowerCase()}.json`,
        `${JSON.stringify({ schemaVersion: 1, savedAt, report })}\n`,
      );
    },
    list,
    remove,
    beginSession(appVersion) {
      const previous = parseSession(readJson(join(input.root, SESSION_FILE)));
      writePrivateFile(
        input.root,
        SESSION_FILE,
        `${JSON.stringify({ startedAt: now(), appVersion })}\n`,
      );
      return previous;
    },
    endSession() {
      deleteFile(join(input.root, SESSION_FILE));
    },
  };
}

export function crashDumpWrittenSince(root: string, since: number, depth = 3): boolean {
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      if (depth > 0 && crashDumpWrittenSince(path, since, depth - 1)) return true;
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith(".dmp")) continue;
    if ((modifiedAt(path) ?? -1) >= since) return true;
  }
  return false;
}
