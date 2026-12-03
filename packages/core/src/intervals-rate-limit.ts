import { createHash } from "node:crypto";
import { retryAfterMsFromHeaders } from "@enduragent/kernel/concurrency";

/** Wait after a 429 that carries no usable Retry-After. */
export const INTERVALS_DEFAULT_RATE_LIMIT_BACKOFF_MS = 10_000;
/** Longest wait one Retry-After can impose, so a bad header cannot block a credential for days. */
export const INTERVALS_MAX_RATE_LIMIT_BACKOFF_MS = 60 * 60_000;

const blockedUntil = new Map<string, number>();

function credentialKey(credential: string): string {
  return createHash("sha256").update(credential, "utf8").digest("hex");
}

function headerRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

function heldResponse(remainingMs: number): Response {
  return new Response(null, {
    status: 429,
    statusText: "Too Many Requests",
    headers: { "retry-after": String(Math.ceil(remainingMs / 1000)) },
  });
}

/**
 * Remembers intervals.icu 429 responses per credential. Until the Retry-After passes, every
 * client of that credential (sync, chat, tools) gets a local 429 carrying the remaining wait
 * instead of reaching intervals.icu again.
 */
export function respectIntervalsRetryAfter(
  credential: string,
  baseFetch: typeof globalThis.fetch,
): typeof globalThis.fetch {
  const key = credentialKey(credential);
  return async (input, init) => {
    // Monotonic time, so a wall-clock jump cannot shorten or stretch the wait.
    const until = blockedUntil.get(key);
    const now = performance.now();
    if (until !== undefined) {
      if (until > now) return heldResponse(until - now);
      blockedUntil.delete(key);
    }
    const response = await baseFetch(input, init);
    if (response.status === 429) {
      const waitMs =
        retryAfterMsFromHeaders(headerRecord(response.headers), Date.now()) ??
        INTERVALS_DEFAULT_RATE_LIMIT_BACKOFF_MS;
      if (waitMs > 0) {
        blockedUntil.set(
          key,
          performance.now() + Math.min(waitMs, INTERVALS_MAX_RATE_LIMIT_BACKOFF_MS),
        );
      }
    }
    return response;
  };
}

export function resetIntervalsRetryAfterForTests(): void {
  blockedUntil.clear();
}
