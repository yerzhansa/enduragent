import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { UsageEventSurface } from "@enduragent/coach-contract";
import { atomicWriteFileSync } from "../io/atomic-write-file-sync.js";

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

export function usageDayMarkFile(surface: UsageEventSurface): string {
  return `usage-app-state-day-${surface}.json`;
}

export function localUsageDay(now: number): string {
  const date = new Date(now);
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export interface UsageDayMark {
  due(now: number): boolean;
  mark(now: number): void;
}

export function createUsageDayMark(input: {
  readonly directory: string;
  readonly surface: UsageEventSurface;
}): UsageDayMark {
  const path = join(input.directory, usageDayMarkFile(input.surface));
  let known: string | undefined;
  const read = (): string | undefined => {
    if (known !== undefined) return known;
    try {
      const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
      const day =
        parsed !== null && typeof parsed === "object" ? (parsed as { day?: unknown }).day : null;
      if (typeof day === "string" && DAY_PATTERN.test(day)) known = day;
    } catch {
      return undefined;
    }
    return known;
  };
  return {
    due: (now) => read() !== localUsageDay(now),
    mark(now) {
      known = localUsageDay(now);
      try {
        mkdirSync(input.directory, { recursive: true, mode: 0o700 });
        atomicWriteFileSync(path, `${JSON.stringify({ day: known })}\n`);
      } catch {
        return;
      }
    },
  };
}
