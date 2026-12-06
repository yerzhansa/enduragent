import { createHash } from "node:crypto";
import { retryAfterMsFromHeaders } from "@enduragent/kernel/concurrency";

export const INTERVALS_DEFAULT_RATE_LIMIT_BACKOFF_MS = 10_000;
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

export function respectIntervalsRetryAfter(
  credential: string,
  baseFetch: typeof globalThis.fetch,
): typeof globalThis.fetch {
  const key = credentialKey(credential);
  return async (input, init) => {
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
          Math.max(
            blockedUntil.get(key) ?? 0,
            performance.now() + Math.min(waitMs, INTERVALS_MAX_RATE_LIMIT_BACKOFF_MS),
          ),
        );
      }
    }
    return response;
  };
}

export function resetIntervalsRetryAfterForTests(): void {
  blockedUntil.clear();
}
