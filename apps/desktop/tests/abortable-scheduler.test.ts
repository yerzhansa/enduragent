import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAbortableScheduler } from "../src/main/abortable-scheduler.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("runs an operation after its delay, and none after the abort", () => {
  const controller = new AbortController();
  const schedule = createAbortableScheduler(controller.signal);
  const first = vi.fn();
  const second = vi.fn();
  schedule(1_000, first);
  schedule(30_000, second);
  vi.advanceTimersByTime(999);
  expect(first).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(first).toHaveBeenCalledOnce();
  controller.abort();
  schedule(1, second);
  vi.advanceTimersByTime(60_000);
  expect(second).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
