import { afterEach, beforeEach, vi } from "vitest";
import { afterAllReadyWork } from "./refreshing-coach.js";

export const CLOCK_STEP_MS = 250;

export function useCoachClock(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(AbortSignal, "timeout").mockImplementation((limitMs) => {
      const limit = new AbortController();
      setTimeout(() => limit.abort(new DOMException("time limit passed", "TimeoutError")), limitMs);
      return limit.signal;
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });
}

export async function pass(ms: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += CLOCK_STEP_MS) {
    await afterAllReadyWork();
    await vi.advanceTimersByTimeAsync(CLOCK_STEP_MS);
  }
  await afterAllReadyWork();
}
