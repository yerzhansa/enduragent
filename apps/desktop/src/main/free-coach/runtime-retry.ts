import { setTimeout as delay } from "node:timers/promises";
import { CredentialRuntimeRefusal, type CredentialDeleteResult } from "../credential-vault.js";

export const RUNTIME_RETRY_LIMIT_MS = 2 * 60 * 1000;
const FIRST_DELAY_MS = 250;
const LONGEST_DELAY_MS = 4_000;

export interface RuntimeRetryClock {
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export const REAL_RUNTIME_RETRY_CLOCK: RuntimeRetryClock = {
  now: () => performance.now(),
  sleep: (ms, signal) => delay(ms, undefined, signal === undefined ? {} : { signal }),
};

export type RuntimeAttempt<T> =
  | { readonly kind: "busy" }
  | { readonly kind: "done"; readonly value: T }
  | { readonly kind: "failed"; readonly error: unknown };

export type RuntimeRetryOutcome<T> =
  | { readonly status: "done"; readonly value: T }
  | { readonly status: "failed"; readonly error: unknown }
  | { readonly status: "limit" }
  | { readonly status: "canceled" };

export interface RuntimeRetryOptions {
  readonly clock: RuntimeRetryClock;
  readonly limitMs: number | null;
  readonly signal?: AbortSignal;
}

export function applyAttempt(apply: () => Promise<void>): () => Promise<RuntimeAttempt<void>> {
  return async () => {
    try {
      await apply();
      return { kind: "done", value: undefined };
    } catch (error) {
      if (error instanceof CredentialRuntimeRefusal && error.reason === "busy-replying") {
        return { kind: "busy" };
      }
      return { kind: "failed", error };
    }
  };
}

export function deleteAttempt(
  remove: () => Promise<CredentialDeleteResult>,
): () => Promise<RuntimeAttempt<CredentialDeleteResult>> {
  return async () => {
    try {
      const result = await remove();
      const busy = result.status === "refused" && result.reason === "runtime-unavailable";
      return busy ? { kind: "busy" } : { kind: "done", value: result };
    } catch (error) {
      return { kind: "failed", error };
    }
  };
}

export async function retryRuntimeStep<T>(
  attempt: () => Promise<RuntimeAttempt<T>>,
  options: RuntimeRetryOptions,
): Promise<RuntimeRetryOutcome<T>> {
  const { clock, limitMs, signal } = options;
  const canceled = (): boolean => signal?.aborted === true;
  const started = clock.now();
  let wait = FIRST_DELAY_MS;
  for (;;) {
    if (canceled()) return { status: "canceled" };
    const result = await attempt();
    if (result.kind === "done") return { status: "done", value: result.value };
    if (result.kind === "failed") return { status: "failed", error: result.error };
    const elapsed = clock.now() - started;
    if (limitMs !== null && elapsed >= limitMs) return { status: "limit" };
    const pause = limitMs === null ? wait : Math.min(wait, limitMs - elapsed);
    try {
      await clock.sleep(pause, signal);
    } catch (error) {
      if (canceled()) return { status: "canceled" };
      return { status: "failed", error };
    }
    wait = Math.min(wait * 2, LONGEST_DELAY_MS);
  }
}
