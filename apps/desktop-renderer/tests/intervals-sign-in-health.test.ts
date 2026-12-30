import { describe, expect, it, vi } from "vitest";
import type { RuntimeConfigSnapshot } from "@enduragent/coach-contract";
import type { DesktopCoachClient, DesktopCoachClientProvider } from "../src/coach-client";
import { createIntervalsSignInHealth } from "../src/intervals-sign-in-health";
import type { IntervalsCredentialMutationResult } from "../src/onboarding/bridge";
import type { TrainingSyncState, TrainingSyncStateListener } from "../src/training-sync";

function snapshot(intervals: Partial<RuntimeConfigSnapshot["intervals"]>): RuntimeConfigSnapshot {
  return {
    schemaVersion: 3,
    llm: { provider: "anthropic", model: "synthetic-model", credential_configured: true },
    intervals: {
      athlete_id: "synthetic-athlete",
      credential_configured: true,
      managedByEnvironment: { athleteId: false },
      ...intervals,
    },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
      managedByEnvironment: {
        historyTokenBudgetRatio: false,
        idleMinutes: false,
        dailyResetHour: false,
        resetArchiveRetentionDays: false,
        timezone: false,
      },
    },
  };
}

function subject(initial: RuntimeConfigSnapshot = snapshot({})) {
  let runtime = initial;
  const call = vi.fn(async (method: string) => (method === "getRuntimeConfig" ? runtime : {}));
  const inner = { handshake: {}, call } as unknown as DesktopCoachClient;
  const replacement = { handshake: {}, call } as unknown as DesktopCoachClient;
  const openListeners = new Set<() => void>();
  const provider = {
    getClient: vi.fn(async () => inner),
    reconnect: vi.fn(async () => replacement),
    close: vi.fn(async () => undefined),
    onConnectionOpen: vi.fn((listener: () => void) => {
      openListeners.add(listener);
      return () => {
        openListeners.delete(listener);
      };
    }),
  } satisfies DesktopCoachClientProvider;
  const published: boolean[] = [];
  const checked: boolean[] = [];
  const health = createIntervalsSignInHealth(provider, {
    getState: () => ({
      setIntervalsSignInRejected: (rejected, wasChecked) => {
        published.push(rejected);
        checked.push(wasChecked);
      },
    }),
  });
  const listeners = new Set<TrainingSyncStateListener>();
  const coordinator = {
    subscribe: vi.fn((listener: TrainingSyncStateListener) => {
      listeners.add(listener);
      listener({ status: "idle" });
      return () => listeners.delete(listener);
    }),
    request: vi.fn(async () => undefined),
  };
  const emit = (state: TrainingSyncState): void => {
    for (const listener of listeners) listener(state);
  };
  const focusTarget = new EventTarget();
  return {
    health,
    provider,
    inner,
    call,
    published,
    checked,
    coordinator,
    emit,
    focusTarget: focusTarget as unknown as Window,
    openConnection: () => {
      for (const listener of openListeners) listener();
    },
    setRuntime: (next: RuntimeConfigSnapshot) => {
      runtime = next;
    },
  };
}

function runtimeReads(call: ReturnType<typeof vi.fn>): number {
  return call.mock.calls.filter(([method]) => method === "getRuntimeConfig").length;
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const NOT_IN_USE: TrainingSyncState = {
  status: "failed",
  operation: 1,
  kind: "not-in-use",
  retryable: true,
};

const SYNC_FAILED: TrainingSyncState = {
  status: "failed",
  operation: 1,
  kind: "operation",
  retryable: true,
};

describe("intervals.icu sign-in health", () => {
  it("publishes the rejected flag from every runtime configuration read", async () => {
    const test = subject(snapshot({ credential_rejected: true }));
    const client = await test.health.clients.getClient();

    await client.call("getRuntimeConfig", {});
    await vi.waitFor(() => expect(test.published).toEqual([true]));

    test.setRuntime(snapshot({ credential_configured: false, credential_rejected: true }));
    await client.call("getRuntimeConfig", {});
    await vi.waitFor(() => expect(test.published).toEqual([true, true]));

    test.setRuntime(snapshot({ credential_configured: false }));
    await client.call("getRuntimeConfig", {});
    await vi.waitFor(() => expect(test.published).toEqual([true, true, false]));

    await client.call("sync", {});
    expect(test.published).toEqual([true, true, false]);
  });

  it("reads runtime configuration at start, after every finished sync, and on focus", async () => {
    const test = subject(snapshot({ credential_rejected: true }));
    const dispose = test.health.follow(test.coordinator, test.focusTarget);
    await vi.waitFor(() => expect(test.published).toEqual([true]));
    expect(runtimeReads(test.call)).toBe(1);

    test.emit({ status: "queued", operation: 1 });
    test.emit({ status: "running", operation: 1 });
    expect(runtimeReads(test.call)).toBe(1);
    test.setRuntime(snapshot({}));
    test.emit({ status: "failed", operation: 1, kind: "operation", retryable: true });
    await vi.waitFor(() => expect(test.published).toEqual([true, false]));

    test.setRuntime(snapshot({ credential_rejected: true }));
    test.emit({
      status: "succeeded",
      operation: 2,
      kind: "no-change",
      droppedActivities: {
        overall: { total: 0, visible: 0, restrictions: [], other: 0 },
        recent7Days: { total: 0, visible: 0, restrictions: [], other: 0 },
      },
    });
    await vi.waitFor(() => expect(test.published).toEqual([true, false, true]));

    test.focusTarget.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(runtimeReads(test.call)).toBe(4));

    dispose();
    test.focusTarget.dispatchEvent(new Event("focus"));
    test.emit({ status: "failed", operation: 3, kind: "operation", retryable: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runtimeReads(test.call)).toBe(4);
  });

  it("clears the flag after a successful sign-in and ignores an older read", async () => {
    const test = subject(snapshot({ credential_rejected: true }));
    let releaseRead!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    test.call.mockImplementationOnce(async () => {
      await gate;
      return snapshot({ credential_rejected: true });
    });
    const client = await test.health.clients.getClient();
    const staleRead = client.call("getRuntimeConfig", {});
    const applied: IntervalsCredentialMutationResult = {
      outcome: "applied",
      current: { slot: "intervals-icu", state: "configured", runtimeState: "active" },
    };

    await expect(test.health.signedIn(Promise.resolve(applied))).resolves.toBe(applied);
    releaseRead();
    await staleRead;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(test.published).toEqual([false]);

    await test.health.signedIn(
      Promise.resolve({ outcome: "refused", reason: "sign-in-denied", current: applied.current }),
    );
    expect(test.published).toEqual([false]);
  });

  it("keeps one wrapper per client and reconnects with the original client", async () => {
    const test = subject();
    const first = await test.health.clients.getClient();
    expect(await test.health.clients.getClient()).toBe(first);
    expect(first).not.toBe(test.inner);

    const next = await test.health.clients.reconnect(first);
    expect(test.provider.reconnect).toHaveBeenCalledWith(test.inner);
    await next.call("getRuntimeConfig", {});
    await vi.waitFor(() => expect(test.published).toEqual([false]));
    await test.health.clients.close();
    expect(test.provider.close).toHaveBeenCalledOnce();
  });

  it("re-reads every 30 seconds while the sign-in is not in use and syncs once the coach has it", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const test = subject(snapshot({ credential_configured: false }));
      const dispose = test.health.follow(test.coordinator, test.focusTarget);
      await settle();
      expect(runtimeReads(test.call)).toBe(1);

      test.emit(NOT_IN_USE);
      await settle();
      expect(runtimeReads(test.call)).toBe(2);
      await vi.advanceTimersByTimeAsync(29_999);
      expect(runtimeReads(test.call)).toBe(2);
      await vi.advanceTimersByTimeAsync(1);
      await settle();
      expect(runtimeReads(test.call)).toBe(3);
      expect(test.coordinator.request).not.toHaveBeenCalled();

      test.setRuntime(snapshot({ credential_configured: true }));
      await vi.advanceTimersByTimeAsync(30_000);
      await settle();
      expect(test.coordinator.request).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(90_000);
      await settle();
      expect(runtimeReads(test.call)).toBe(7);
      expect(test.coordinator.request).toHaveBeenCalledOnce();

      test.emit({ status: "queued", operation: 2 });
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(runtimeReads(test.call)).toBe(7);
      dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("syncs on window focus once the coach has the saved sign-in", async () => {
    const test = subject(snapshot({ credential_configured: false }));
    const dispose = test.health.follow(test.coordinator, test.focusTarget);
    test.emit(NOT_IN_USE);
    await vi.waitFor(() => expect(runtimeReads(test.call)).toBe(2));

    test.setRuntime(snapshot({ credential_configured: true }));
    test.focusTarget.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(test.coordinator.request).toHaveBeenCalledOnce());
    dispose();
  });

  it("does not sync again while the coach keeps reporting the key and sync keeps refusing", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const test = subject(snapshot({ credential_configured: true }));
      const dispose = test.health.follow(test.coordinator, test.focusTarget);
      test.emit(NOT_IN_USE);
      await settle();
      expect(test.coordinator.request).toHaveBeenCalledOnce();

      test.emit({ status: "queued", operation: 2 });
      test.emit({ status: "running", operation: 2 });
      test.emit({ ...NOT_IN_USE, operation: 2 });
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      test.focusTarget.dispatchEvent(new Event("focus"));
      await settle();
      expect(runtimeReads(test.call)).toBeGreaterThan(10);
      expect(test.coordinator.request).toHaveBeenCalledOnce();

      test.setRuntime(snapshot({ credential_configured: false }));
      await vi.advanceTimersByTimeAsync(30_000);
      test.setRuntime(snapshot({ credential_configured: true }));
      await vi.advanceTimersByTimeAsync(30_000);
      await settle();
      expect(test.coordinator.request).toHaveBeenCalledTimes(2);
      dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("syncs once when a new sign-in replaces the one that intervals.icu refused", async () => {
    const test = subject(snapshot({ credential_checked: true, credential_rejected: true }));
    const dispose = test.health.follow(test.coordinator, test.focusTarget);
    test.emit(SYNC_FAILED);
    await settle();
    test.focusTarget.dispatchEvent(new Event("focus"));
    await settle();
    expect(test.coordinator.request).not.toHaveBeenCalled();

    test.setRuntime(snapshot({}));
    await test.health.refresh();
    await settle();
    expect(test.coordinator.request).toHaveBeenCalledOnce();

    test.emit({ status: "queued", operation: 2 });
    test.emit({ ...SYNC_FAILED, operation: 2 });
    await settle();
    await test.health.refresh();
    await settle();
    expect(test.coordinator.request).toHaveBeenCalledOnce();
    dispose();
  });

  it("syncs after a refused sign-in was disconnected and a new one was saved", async () => {
    const test = subject(snapshot({ credential_checked: true, credential_rejected: true }));
    const dispose = test.health.follow(test.coordinator, test.focusTarget);
    test.emit(SYNC_FAILED);
    await settle();

    test.setRuntime(snapshot({ credential_configured: false }));
    await test.health.refresh();
    await settle();
    expect(test.coordinator.request).not.toHaveBeenCalled();

    test.setRuntime(snapshot({}));
    await test.health.refresh();
    await settle();
    expect(test.coordinator.request).toHaveBeenCalledOnce();
    dispose();
  });

  it("starts no sync for a new sign-in when the window shows no failed sync", async () => {
    const test = subject(snapshot({ credential_checked: true, credential_rejected: true }));
    const dispose = test.health.follow(test.coordinator, test.focusTarget);
    await settle();

    test.setRuntime(snapshot({}));
    await test.health.refresh();
    await settle();
    expect(test.coordinator.request).not.toHaveBeenCalled();
    dispose();
  });

  it("re-reads every minute outside not-in-use, never during a sync, and stops on dispose", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const test = subject(snapshot({ credential_configured: true }));
      const dispose = test.health.follow(test.coordinator, test.focusTarget);
      await settle();
      expect(runtimeReads(test.call)).toBe(1);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(runtimeReads(test.call)).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      await settle();
      expect(runtimeReads(test.call)).toBe(2);
      expect(test.published.at(-1)).toBe(false);
      test.setRuntime(snapshot({ credential_rejected: true }));
      await vi.advanceTimersByTimeAsync(60_000);
      await settle();
      expect(runtimeReads(test.call)).toBe(3);
      expect(test.published.at(-1)).toBe(true);

      test.emit({ status: "queued", operation: 1 });
      test.emit({ status: "running", operation: 1 });
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(runtimeReads(test.call)).toBe(3);

      test.emit({ status: "failed", operation: 1, kind: "operation", retryable: true });
      await settle();
      expect(runtimeReads(test.call)).toBe(4);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(runtimeReads(test.call)).toBe(9);

      test.setRuntime(snapshot({ credential_configured: false }));
      test.emit({ ...NOT_IN_USE, operation: 2 });
      await settle();
      expect(runtimeReads(test.call)).toBe(10);
      dispose();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(runtimeReads(test.call)).toBe(10);
      expect(vi.getTimerCount()).toBe(0);
      expect(test.coordinator.request).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes call arguments through unchanged", async () => {
    const test = subject();
    const client = await test.health.clients.getClient();
    const signal = new AbortController().signal;

    await client.call("sync", {});
    await client.call("sync", {}, { signal });

    expect(test.call.mock.calls).toEqual([
      ["sync", {}],
      ["sync", {}, { signal }],
    ]);
  });

  it("counts the sign-in as checked only when the daemon got an answer for it or a sign-in applied, until a new connection", async () => {
    const test = subject();
    const dispose = test.health.follow(test.coordinator, test.focusTarget);
    await vi.waitFor(() => expect(test.checked).toEqual([false]));

    test.emit({ status: "failed", operation: 2, kind: "operation", retryable: true });
    await vi.waitFor(() => expect(test.checked).toEqual([false, false]));

    test.setRuntime(snapshot({ credential_checked: true }));
    test.emit({ status: "failed", operation: 3, kind: "operation", retryable: true });
    await vi.waitFor(() => expect(test.checked).toEqual([false, false, true]));

    test.setRuntime(snapshot({}));
    await test.health.signedIn(
      Promise.resolve({
        outcome: "applied",
        current: { slot: "intervals-icu", state: "configured", runtimeState: "active" },
      }),
    );
    test.focusTarget.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(test.checked).toEqual([false, false, true, true, true]));

    test.openConnection();
    await vi.waitFor(() => expect(test.checked).toEqual([false, false, true, true, true, false]));
    dispose();
  });

  it("tells listeners on its clients when the provider opens a new connection", () => {
    const test = subject();
    const listener = vi.fn();
    const stop = test.health.clients.onConnectionOpen(listener);

    test.openConnection();
    expect(listener).toHaveBeenCalledOnce();

    stop();
    test.openConnection();
    expect(listener).toHaveBeenCalledOnce();
  });
});
