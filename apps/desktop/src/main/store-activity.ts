import type { StoreCall } from "./store-update-adapter.js";
import type { TimerHandle } from "./update-state-machine.js";

export interface StoreClock {
  now(): number;
  setTimeout(callback: () => void, delayMs: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

export const SYSTEM_STORE_CLOCK: StoreClock = Object.freeze({
  now: () => Date.now(),
  setTimeout(callback: () => void, delayMs: number): TimerHandle {
    const handle = globalThis.setTimeout(callback, delayMs);
    handle.unref();
    return handle;
  },
  clearTimeout: (handle: TimerHandle) =>
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
});

export type StoreLimit = "question" | "permission" | "stall" | "download" | "stepOne" | "install";

export interface StoreActivity {
  run<Value>(call: StoreCall<Value>, onAnswer: (value: Value) => void): void;
  whileOpen<Report>(onReport: (report: Report) => void): (report: Report) => void;
  limit(name: StoreLimit, delayMs: number, onLimit: () => void): void;
  clearLimit(name: StoreLimit): void;
  end(how: "answered" | "cancel" | "leave"): void;
}

export function createStoreActivity(input: {
  readonly clock: StoreClock;
  readonly onError: () => void;
}): StoreActivity {
  const timers = new Map<StoreLimit, TimerHandle>();
  let running: StoreCall<unknown> | undefined;
  let open = true;

  const guarded = (action: () => void): void => {
    if (!open) return;
    try {
      action();
    } catch {
      input.onError();
    }
  };

  const clearLimit = (name: StoreLimit): void => {
    const timer = timers.get(name);
    if (timer === undefined) return;
    timers.delete(name);
    input.clock.clearTimeout(timer);
  };

  return {
    run(call, onAnswer) {
      running = call;
      call.answer.then(
        (value) => guarded(() => onAnswer(value)),
        () => guarded(input.onError),
      );
    },
    whileOpen: (onReport) => (report) => guarded(() => onReport(report)),
    limit(name, delayMs, onLimit) {
      clearLimit(name);
      timers.set(
        name,
        input.clock.setTimeout(() => {
          timers.delete(name);
          guarded(onLimit);
        }, delayMs),
      );
    },
    clearLimit,
    end(how) {
      if (!open) return;
      open = false;
      for (const name of timers.keys()) clearLimit(name);
      if (how !== "answered") running?.giveUp(how);
    },
  };
}
