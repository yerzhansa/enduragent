import {
  buildUsageEventBody,
  type UsageEvent,
  type UsageEventOs,
  type UsageEventSurface,
} from "@enduragent/coach-contract";

export type UsageConsent = "pending" | "granted" | "denied";

export interface UsageEventResponse {
  readonly status: number;
  readonly headers?: { get(name: string): string | null };
  readonly body?: { cancel(): Promise<void> } | null;
}

export type UsageEventRequest = (url: string, init: RequestInit) => Promise<UsageEventResponse>;

export interface UsageEventTimer {
  unref?(): unknown;
}

export interface UsageEventClientInput {
  readonly surface: UsageEventSurface;
  readonly appVersion: string;
  readonly os?: UsageEventOs;
  readonly endpoint: string | undefined;
  readonly installId: () => string | undefined;
  readonly consent: () => UsageConsent;
  readonly request?: UsageEventRequest;
  readonly now?: () => number;
  readonly timeoutMs?: number;
  readonly maxBuffered?: number;
  readonly maxQueued?: number;
  readonly setTimeout?: (callback: () => void, ms: number) => UsageEventTimer;
  readonly clearTimeout?: (timer: UsageEventTimer) => void;
}

export type UsageEventSendOutcome =
  | "accepted"
  | "rejected"
  | "rate-limited"
  | "failed"
  | "dropped-invalid"
  | "dropped-paused"
  | "dropped-denied"
  | "dropped-full";

export interface UsageEventClientStats {
  readonly buffered: number;
  readonly queued: number;
  readonly outcomes: Readonly<Partial<Record<UsageEventSendOutcome, number>>>;
}

export interface UsageEventRecorder {
  record(event: UsageEvent): void;
}

export interface UsageEventClient extends UsageEventRecorder {
  refresh(): void;
  dropBuffered(): void;
  settled(): Promise<void>;
  stats(): UsageEventClientStats;
  close(): void;
}

export const USAGE_EVENT_TIMEOUT_MS = 5_000;
export const USAGE_EVENT_MAX_BUFFERED = 100;
export const USAGE_EVENT_MAX_QUEUED = 50;
export const USAGE_EVENT_DEFAULT_RETRY_AFTER_MS = 60_000;
export const USAGE_EVENT_MAX_RETRY_AFTER_MS = 60 * 60_000;

export const NO_USAGE_EVENTS: UsageEventRecorder = Object.freeze({
  record: (_event: UsageEvent) => undefined,
});

function retryAfterMs(response: UsageEventResponse): number {
  const header = response.headers?.get("retry-after")?.trim() ?? "";
  const seconds = /^\d{1,6}$/u.test(header) ? Number(header) : Number.NaN;
  if (!Number.isSafeInteger(seconds)) return USAGE_EVENT_DEFAULT_RETRY_AFTER_MS;
  return Math.min(Math.max(seconds * 1_000, 1_000), USAGE_EVENT_MAX_RETRY_AFTER_MS);
}

function defaultRequest(url: string, init: RequestInit): Promise<UsageEventResponse> {
  return fetch(url, init);
}

function disabledUsageEventClient(): UsageEventClient {
  return {
    record: (_event) => undefined,
    refresh: () => undefined,
    dropBuffered: () => undefined,
    settled: () => Promise.resolve(),
    stats: () => ({ buffered: 0, queued: 0, outcomes: {} }),
    close: () => undefined,
  };
}

export function createUsageEventClient(input: UsageEventClientInput): UsageEventClient {
  const endpoint = input.endpoint;
  if (endpoint === undefined) return disabledUsageEventClient();
  const request = input.request ?? defaultRequest;
  const now = input.now ?? Date.now;
  const timeoutMs = input.timeoutMs ?? USAGE_EVENT_TIMEOUT_MS;
  const maxBuffered = input.maxBuffered ?? USAGE_EVENT_MAX_BUFFERED;
  const maxQueued = input.maxQueued ?? USAGE_EVENT_MAX_QUEUED;
  const schedule =
    input.setTimeout ?? ((callback, ms) => globalThis.setTimeout(callback, ms) as UsageEventTimer);
  const unschedule =
    input.clearTimeout ??
    ((timer) => globalThis.clearTimeout(timer as ReturnType<typeof globalThis.setTimeout>));
  const buffered: UsageEvent[] = [];
  const outcomes: Partial<Record<UsageEventSendOutcome, number>> = {};
  const inFlight = new Set<AbortController>();
  let installId: string | undefined;
  let installIdResolved = false;
  let tail: Promise<void> = Promise.resolve();
  let queued = 0;
  let pausedUntil = 0;
  let epoch = 0;
  let closed = false;

  const count = (outcome: UsageEventSendOutcome): void => {
    outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
  };

  const resolveInstallId = (): string | undefined => {
    if (!installIdResolved) {
      installIdResolved = true;
      installId = input.installId();
    }
    return installId;
  };

  const post = async (body: string, queuedEpoch: number): Promise<UsageEventSendOutcome> => {
    if (closed || queuedEpoch !== epoch || input.consent() !== "granted") return "dropped-denied";
    if (now() < pausedUntil) return "dropped-paused";
    const controller = new AbortController();
    inFlight.add(controller);
    const timer = schedule(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const response = await request(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        credentials: "omit",
        redirect: "error",
        signal: controller.signal,
      });
      await response.body?.cancel();
      if (response.status === 429) {
        pausedUntil = now() + retryAfterMs(response);
        return "rate-limited";
      }
      return response.status >= 200 && response.status <= 299 ? "accepted" : "rejected";
    } catch {
      return "failed";
    } finally {
      unschedule(timer);
      inFlight.delete(controller);
    }
  };

  const enqueue = (event: UsageEvent): void => {
    const id = resolveInstallId();
    const body =
      id === undefined
        ? undefined
        : buildUsageEventBody(
            {
              installId: id,
              surface: input.surface,
              appVersion: input.appVersion,
              ...(input.os === undefined ? {} : { os: input.os }),
            },
            event,
          );
    if (body === undefined) {
      count("dropped-invalid");
      return;
    }
    if (queued >= maxQueued) {
      count("dropped-full");
      return;
    }
    queued += 1;
    const payload = JSON.stringify(body);
    const queuedEpoch = epoch;
    tail = tail
      .then(() => post(payload, queuedEpoch))
      .then(
        (outcome) => count(outcome),
        () => count("failed"),
      )
      .finally(() => {
        queued -= 1;
      });
  };

  const dropUnsent = (): void => {
    buffered.length = 0;
    epoch += 1;
    for (const controller of inFlight) controller.abort();
  };

  const flushBuffered = (): void => {
    const pending = buffered.splice(0, buffered.length);
    for (const event of pending) enqueue(event);
  };

  const evaluate = (): UsageConsent => {
    const consent = input.consent();
    if (consent === "denied") dropUnsent();
    if (consent === "granted") flushBuffered();
    return consent;
  };

  return {
    record(event) {
      if (closed) return;
      try {
        const consent = evaluate();
        if (consent === "granted") enqueue(event);
        else if (consent === "pending") {
          if (buffered.length < maxBuffered) buffered.push(event);
          else count("dropped-full");
        }
      } catch {
        count("failed");
      }
    },
    refresh() {
      if (closed) return;
      try {
        evaluate();
      } catch {
        count("failed");
      }
    },
    dropBuffered() {
      dropUnsent();
    },
    settled() {
      return tail;
    },
    stats() {
      return { buffered: buffered.length, queued, outcomes: { ...outcomes } };
    },
    close() {
      closed = true;
      dropUnsent();
    },
  };
}
