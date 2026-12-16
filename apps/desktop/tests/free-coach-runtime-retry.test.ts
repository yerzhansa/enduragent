import { describe, expect, it } from "vitest";
import { CredentialRuntimeRefusal } from "../src/main/credential-vault.js";
import {
  RUNTIME_RETRY_LIMIT_MS,
  applyAttempt,
  deleteAttempt,
  retryRuntimeStep,
} from "../src/main/free-coach/runtime-retry.js";
import { testClock } from "./helpers/free-coach-test-clock.js";

describe("the Free Coach runtime retry", () => {
  it("retries only a busy refusal, 250 ms doubling to 4 s, until the step lands", async () => {
    const clock = testClock();
    let calls = 0;
    const outcome = await retryRuntimeStep(
      applyAttempt(async () => {
        calls += 1;
        if (calls < 8) throw new CredentialRuntimeRefusal("busy-replying");
      }),
      { clock, limitMs: RUNTIME_RETRY_LIMIT_MS },
    );

    expect(outcome).toEqual({ status: "done", value: undefined });
    expect(clock.sleeps).toEqual([250, 500, 1_000, 2_000, 4_000, 4_000, 4_000]);
  });

  it("stops at once on any other refusal or error", async () => {
    const clock = testClock();
    const refusal = new CredentialRuntimeRefusal("credential-required");
    await expect(
      retryRuntimeStep(
        applyAttempt(async () => {
          throw refusal;
        }),
        { clock, limitMs: RUNTIME_RETRY_LIMIT_MS },
      ),
    ).resolves.toEqual({ status: "failed", error: refusal });
    expect(clock.sleeps).toEqual([]);
  });

  it("gives up at the two-minute limit while the runtime stays busy", async () => {
    const clock = testClock();
    const outcome = await retryRuntimeStep(
      applyAttempt(async () => {
        throw new CredentialRuntimeRefusal("busy-replying");
      }),
      { clock, limitMs: RUNTIME_RETRY_LIMIT_MS },
    );

    expect(outcome).toEqual({ status: "limit" });
    expect(clock.now()).toBe(RUNTIME_RETRY_LIMIT_MS);
  });

  it("keeps waiting with no limit, and stops when canceled", async () => {
    const clock = testClock();
    const cancel = new AbortController();
    let calls = 0;
    const outcome = await retryRuntimeStep(
      deleteAttempt(async () => {
        calls += 1;
        if (calls === 60) cancel.abort();
        return { slot: "enduragent-free", status: "refused", reason: "runtime-unavailable" };
      }),
      { clock, limitMs: null, signal: cancel.signal },
    );

    expect(outcome).toEqual({ status: "canceled" });
    expect(clock.now()).toBeGreaterThan(RUNTIME_RETRY_LIMIT_MS);
  });

  it("treats only a delete that the runtime refused while busy as busy", async () => {
    const clock = testClock();
    const diverged = {
      slot: "enduragent-free",
      status: "refused",
      reason: "runtime-state-diverged",
    } as const;
    await expect(
      retryRuntimeStep(
        deleteAttempt(async () => diverged),
        { clock, limitMs: RUNTIME_RETRY_LIMIT_MS },
      ),
    ).resolves.toEqual({ status: "done", value: diverged });
    expect(clock.sleeps).toEqual([]);
  });
});
