import { afterEach, describe, expect, it, vi } from "vitest";
import { settledWithin } from "../src/settled-within.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("waiting a limited time for work to settle", () => {
  it("ends the wait when the work settles, and clears its timer", async () => {
    vi.useFakeTimers();
    await settledWithin(() => Promise.resolve(), 30_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears its timer when the work fails", async () => {
    vi.useFakeTimers();
    await expect(
      settledWithin(() => Promise.reject(new Error("The laps read failed.")), 30_000),
    ).rejects.toThrow("The laps read failed.");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops waiting at the limit", async () => {
    vi.useFakeTimers();
    let done = false;
    const waited = settledWithin(
      () => new Promise<void>((resolve) => setTimeout(resolve, 60_000)),
      30_000,
    ).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await waited;
    expect(done).toBe(true);
  });
});
