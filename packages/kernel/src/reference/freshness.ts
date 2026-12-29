export const FRESH_MS = 24 * 60 * 60 * 1000;
export const STALE_MS = 48 * 60 * 60 * 1000;
export const CRITICAL_MS = 7 * 24 * 60 * 60 * 1000;
export const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export type ReferenceFreshness = "fresh" | "flag" | "stale" | "critical";

export function referenceFreshnessAt(instant: string, now: Date = new Date()): ReferenceFreshness {
  const refreshedAt = Date.parse(instant);
  const evaluatedAt = now.getTime();
  if (!Number.isFinite(refreshedAt) || !Number.isFinite(evaluatedAt)) return "stale";
  const elapsed = evaluatedAt - refreshedAt;
  if (elapsed < -FUTURE_TOLERANCE_MS) return "stale";
  if (elapsed >= CRITICAL_MS) return "critical";
  if (elapsed >= STALE_MS) return "stale";
  if (elapsed >= FRESH_MS) return "flag";
  return "fresh";
}

export const LATEST_RETENTION_DAYS = 7;

export const MUTEX_ACQUIRE_TIMEOUT_MS = 30_000;
export const SYNC_OPERATION_TIMEOUT_MS = 120_000;
export const SYNC_COOLDOWN_MS = 30_000;
export const MUTEX_HOT_WARN_MS = 10_000;
export const SCHEDULED_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const PER_REQUEST_TIMEOUT_MS = 30_000;
