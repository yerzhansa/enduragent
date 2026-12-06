import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetIntervalsRetryAfterForTests,
  respectIntervalsRetryAfter,
} from "../src/intervals-rate-limit.js";

const CREDENTIAL = "fixture-api-key";

function rateLimited(retryAfterSeconds: number): Response {
  return new Response(null, {
    status: 429,
    headers: { "retry-after": String(retryAfterSeconds) },
  });
}

function deferred(): { promise: Promise<Response>; resolve: (response: Response) => void } {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

beforeEach(() => {
  resetIntervalsRetryAfterForTests();
  vi.useFakeTimers({ toFake: ["performance", "Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  resetIntervalsRetryAfterForTests();
});

describe("intervals.icu Retry-After backoff", () => {
  it("holds calls without reaching intervals.icu while a Retry-After window is open", async () => {
    const baseFetch = vi.fn(async () => rateLimited(30));
    const wrapped = respectIntervalsRetryAfter(CREDENTIAL, baseFetch);

    await wrapped("https://intervals.test/api/v1/athlete/0/activities");
    const held = await wrapped("https://intervals.test/api/v1/athlete/0/wellness");

    expect(held.status).toBe(429);
    expect(baseFetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the longer window when a shorter concurrent 429 arrives later", async () => {
    const longReply = deferred();
    const shortReply = deferred();
    const baseFetch = vi
      .fn<typeof globalThis.fetch>()
      .mockReturnValueOnce(longReply.promise)
      .mockReturnValueOnce(shortReply.promise)
      .mockResolvedValue(new Response(null, { status: 200 }));
    const wrapped = respectIntervalsRetryAfter(CREDENTIAL, baseFetch);

    const first = wrapped("https://intervals.test/api/v1/athlete/0/activities");
    const second = wrapped("https://intervals.test/api/v1/athlete/0/wellness");
    longReply.resolve(rateLimited(60));
    await first;
    shortReply.resolve(rateLimited(10));
    await second;

    vi.advanceTimersByTime(11_000);
    const during = await wrapped("https://intervals.test/api/v1/athlete/0/events");
    expect(during.status).toBe(429);
    expect(baseFetch).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(50_000);
    const after = await wrapped("https://intervals.test/api/v1/athlete/0/events");
    expect(after.status).toBe(200);
    expect(baseFetch).toHaveBeenCalledTimes(3);
  });
});
