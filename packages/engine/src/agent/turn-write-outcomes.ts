import type { TurnWriteRecord } from "./turn-context.js";

export function transcriptWriteFailureReason(
  error: unknown,
): "record-too-large" | "storage-full" | "permission-denied" | "unsafe-target" | "write-failed" {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "TRANSCRIPT_RECORD_TOO_LARGE") return "record-too-large";
  if (code === "ENOSPC") return "storage-full";
  if (code === "EACCES" || code === "EPERM") return "permission-denied";
  if (
    code === "ELOOP" ||
    code === "EISDIR" ||
    code === "ENOTDIR" ||
    code === "TRANSCRIPT_UNSAFE_TARGET"
  ) {
    return "unsafe-target";
  }
  return "write-failed";
}

export function committedWriteSummary(name: string, result: unknown): string | undefined {
  if (result === null || typeof result !== "object") return undefined;
  const out = result as {
    created?: unknown;
    deleted?: unknown;
    saved?: unknown;
    recorded?: unknown;
    updated?: unknown;
  };
  if (out.created === true) return "created a workout on the calendar";
  if (out.deleted === true) return "deleted a scheduled workout";
  if (out.updated === true && name === "intervals_update_workout") {
    return "updated a scheduled workout";
  }
  if (out.saved === true && name === "memory_write") return "saved athlete memory";
  if (out.recorded === true && name === "ledger_append") return "recorded an athlete event";
  if (out.saved === true && name === "plan_save") return "saved the training plan";
  return undefined;
}

export function wasSavedBefore(result: unknown): boolean {
  return (result as { duplicate?: unknown } | null | undefined)?.duplicate === true;
}

export function savedOnlyNotes({ writesCommitted, notesSaved }: TurnWriteRecord): boolean {
  return writesCommitted > 0 && notesSaved === writesCommitted;
}

export function warnFailedAfterWrite(writes: TurnWriteRecord, error: unknown): void {
  console.warn(
    JSON.stringify({
      event: "turn_failed_after_write",
      writesCommitted: writes.writesCommitted,
      lastWriteSummary: writes.lastWriteSummary,
      error: (error instanceof Error ? error.message : String(error)).slice(0, 200),
    }),
  );
}
