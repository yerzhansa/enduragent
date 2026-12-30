import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoachClientCallTimeoutError, CoachRpcRemoteError } from "@enduragent/coach-client";
import { CredentialReapplyInterrupted } from "../src/main/credential-runtime.js";
import { CredentialRuntimeRefusal } from "../src/main/credential-vault.js";
import { createIntervalsSignInRetry } from "../src/main/intervals-sign-in-retry.js";

type Outcome =
  | "active"
  | "ownership-unavailable"
  | "busy-replying"
  | "call-timed-out"
  | "interrupted"
  | "late-coach-error"
  | "nothing-saved"
  | "credential-required"
  | "coach-not-ready"
  | "vault-failed";

function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve: () => resolve() };
}

function subject(outcomes: Outcome[] = []) {
  let online = true;
  const powerMonitor = new EventEmitter();
  const shutdown = new AbortController();
  const attempts: number[] = [];
  const startedAt = Date.now();
  const reapply = async (outcome: Outcome) => {
    if (outcome === "active") return "active" as const;
    if (outcome === "coach-not-ready") throw new TypeError();
    if (outcome === "call-timed-out") {
      throw new CoachClientCallTimeoutError("configureRuntime", 30_000);
    }
    if (outcome === "interrupted") throw new CredentialReapplyInterrupted();
    if (outcome === "late-coach-error") {
      await new Promise((resolve) => setTimeout(resolve, 27_000));
      throw new CoachRpcRemoteError(-32603, "Internal error");
    }
    if (outcome === "busy-replying") throw new CredentialRuntimeRefusal("busy-replying");
    throw outcome === "credential-required"
      ? new CredentialRuntimeRefusal("credential-required")
      : new CredentialRuntimeRefusal("ownership-unavailable");
  };
  const vault = {
    retryFailed: vi.fn(async () => {
      attempts.push(Date.now() - startedAt);
      const outcome = outcomes.shift() ?? "ownership-unavailable";
      if (outcome === "vault-failed") throw new Error("synthetic vault failure");
      if (outcome === "nothing-saved") return;
      await retry.observe("intervals-icu", () => reapply(outcome)).catch(() => undefined);
    }),
  };
  const settled = vi.fn();
  const retry = createIntervalsSignInRetry(
    { vault, net: { isOnline: () => online }, powerMonitor, onSettled: settled },
    shutdown.signal,
  );
  return {
    retry,
    settled,
    vault,
    attempts,
    powerMonitor,
    shutdown,
    setOnline(next: boolean) {
      online = next;
    },
    async launchRefused(reason: Outcome = "ownership-unavailable") {
      await expect(retry.observe("intervals-icu", () => reapply(reason))).rejects.toBeInstanceOf(
        reason === "call-timed-out" ? CoachClientCallTimeoutError : CredentialRuntimeRefusal,
      );
    },
  };
}

const MINUTE = 60_000;

describe("intervals.icu sign-in retry", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("makes the first attempt 15 seconds after the network refusal", async () => {
    const test = subject(["active"]);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(14_999);
    expect(test.vault.retryFailed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(test.attempts).toEqual([15_000]);
  });

  it("re-checks every 15 seconds while offline without spending an attempt", async () => {
    const test = subject(["ownership-unavailable", "active"]);
    test.setOnline(false);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(test.vault.retryFailed).not.toHaveBeenCalled();

    test.setOnline(true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(test.attempts).toEqual([10 * MINUTE + 15_000]);

    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(test.attempts).toEqual([10 * MINUTE + 15_000, 11 * MINUTE + 15_000]);
  });

  it("stops after an attempt activates the sign-in", async () => {
    const test = subject(["active"]);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.attempts).toEqual([15_000]);
  });

  it("keeps the schedule when an attempt finds the coach not ready", async () => {
    const test = subject(["coach-not-ready", "active"]);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.attempts).toEqual([15_000, 15_000 + MINUTE]);
  });

  it("keeps retrying when the coach is busy replying", async () => {
    const test = subject(["busy-replying", "active"]);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.attempts).toEqual([15_000, 20_000]);
  });

  it.each(["busy-replying", "call-timed-out"] as const)(
    "tries again 5 seconds after %s, for as long as the reply runs",
    async (reason) => {
      const test = subject([...Array.from({ length: 40 }, () => reason), "active"]);
      await test.launchRefused(reason);

      await vi.advanceTimersByTimeAsync(60 * MINUTE);
      expect(test.attempts).toEqual(Array.from({ length: 41 }, (_, index) => (index + 1) * 5_000));
    },
  );

  it("starts the network schedule at its first delay when a reply came before", async () => {
    const test = subject(["busy-replying", "ownership-unavailable", "ownership-unavailable"]);
    await test.launchRefused("busy-replying");

    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(test.attempts).toEqual([5_000, 10_000, 25_000, 25_000 + MINUTE]);
  });

  it("goes on with the network schedule after a reply in between", async () => {
    const test = subject([
      "ownership-unavailable",
      "busy-replying",
      "ownership-unavailable",
      "active",
    ]);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.attempts).toEqual([15_000, 15_000 + MINUTE, 20_000 + MINUTE, 20_000 + 3 * MINUTE]);
  });

  it("keeps the planned retry of the saved sign-in when a new one is refused for good", async () => {
    const test = subject(["active"]);
    await test.launchRefused();
    await expect(
      test.retry.observeNewSignIn("intervals-icu", async () => {
        throw new CredentialRuntimeRefusal("credential-required");
      }),
    ).rejects.toBeInstanceOf(CredentialRuntimeRefusal);

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.attempts).toEqual([15_000]);
  });

  it("tries a new sign-in again when it met a reply", async () => {
    const test = subject(["active"]);
    await expect(
      test.retry.observeNewSignIn("intervals-icu", async () => {
        throw new CredentialRuntimeRefusal("busy-replying");
      }),
    ).rejects.toBeInstanceOf(CredentialRuntimeRefusal);

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.attempts).toEqual([5_000]);
  });

  it("drops the planned retry when a new sign-in works", async () => {
    const test = subject();
    await test.launchRefused();
    await test.retry.observeNewSignIn("intervals-icu", async () => undefined);

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.attempts).toEqual([]);
  });

  it("tries again 5 seconds after an attempt that a change of the athlete interrupted", async () => {
    const test = subject(["interrupted", "ownership-unavailable", "active"]);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.attempts).toEqual([15_000, 20_000, 20_000 + MINUTE]);
  });

  it("takes an error after the coach's own limit of 25 seconds for a reply", async () => {
    const test = subject(["late-coach-error", "active"]);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(15_000 + 27_000);
    expect(test.retry.waitsForReply()).toBe(true);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.attempts).toEqual([15_000, 15_000 + 27_000 + 5_000]);
  });

  it("asks the vault only for the intervals.icu sign-in", async () => {
    const test = subject(["active"]);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(15_000);
    expect(test.vault.retryFailed).toHaveBeenCalledExactlyOnceWith("intervals-icu");
  });

  describe("while it waits for a reply", () => {
    it("says so until a retry works, and then reports it once", async () => {
      const test = subject(["busy-replying", "call-timed-out", "interrupted", "active"]);
      expect(test.retry.waitsForReply()).toBe(false);
      await test.launchRefused("busy-replying");

      expect(test.retry.waitsForReply()).toBe(true);
      await vi.advanceTimersByTimeAsync(19_999);
      expect(test.retry.waitsForReply()).toBe(true);
      expect(test.settled).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(test.retry.waitsForReply()).toBe(false);
      expect(test.settled).toHaveBeenCalledOnce();
    });

    it("goes on saying so until the vault has stored the result of a retry", async () => {
      const test = subject();
      await test.launchRefused("busy-replying");
      const stored = deferred();
      test.vault.retryFailed.mockImplementationOnce(async () => {
        await test.retry.observe("intervals-icu", async () => "active");
        await stored.promise;
      });

      await vi.advanceTimersByTimeAsync(5_000);
      expect(test.retry.waitsForReply()).toBe(true);
      expect(test.settled).not.toHaveBeenCalled();

      stored.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(test.retry.waitsForReply()).toBe(false);
      expect(test.settled).toHaveBeenCalledOnce();
    });

    it("stops saying so when the network is the reason, and still tries again", async () => {
      const test = subject(["ownership-unavailable", "active"]);
      await test.launchRefused("busy-replying");

      await vi.advanceTimersByTimeAsync(5_000);
      expect(test.retry.waitsForReply()).toBe(false);
      expect(test.settled).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(60 * MINUTE);
      expect(test.attempts).toEqual([5_000, 20_000]);
      expect(test.settled).toHaveBeenCalledTimes(2);
    });

    it("reports when a retry after a network refusal meets a reply", async () => {
      const test = subject(["ownership-unavailable", "busy-replying"]);
      await test.launchRefused();

      await vi.advanceTimersByTimeAsync(15_000);
      expect(test.settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(test.retry.waitsForReply()).toBe(true);
      expect(test.settled).toHaveBeenCalledOnce();
    });

    it("stops saying so when the computer is offline", async () => {
      const test = subject(["active"]);
      await test.launchRefused("busy-replying");
      test.setOnline(false);

      await vi.advanceTimersByTimeAsync(5_000);
      expect(test.retry.waitsForReply()).toBe(false);
      expect(test.settled).toHaveBeenCalledOnce();
    });

    it("stops saying so when the sign-in is refused for good or is gone", async () => {
      for (const outcome of ["credential-required", "nothing-saved"] as const) {
        const test = subject([outcome]);
        await test.launchRefused("busy-replying");

        await vi.advanceTimersByTimeAsync(5_000);
        expect(test.retry.waitsForReply()).toBe(false);
        expect(test.settled).toHaveBeenCalledOnce();
        test.shutdown.abort();
      }
    });

    it("follows a new sign-in that is made while a retry of the older one runs", async () => {
      const test = subject();
      await test.launchRefused();
      const running = deferred();
      test.vault.retryFailed.mockImplementationOnce(() => running.promise);
      await vi.advanceTimersByTimeAsync(15_000);

      await expect(
        test.retry.observeNewSignIn("intervals-icu", async () => {
          throw new CredentialRuntimeRefusal("busy-replying");
        }),
      ).rejects.toBeInstanceOf(CredentialRuntimeRefusal);
      expect(test.retry.waitsForReply()).toBe(true);

      running.resolve();
      await vi.advanceTimersByTimeAsync(4_999);
      expect(test.vault.retryFailed).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(test.vault.retryFailed).toHaveBeenCalledTimes(2);
    });

    it("leaves nothing behind at shutdown", async () => {
      const test = subject();
      await test.launchRefused("busy-replying");

      test.shutdown.abort();
      expect(test.retry.waitsForReply()).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it("stops after a refusal that is not about the network", async () => {
    const test = subject(["credential-required"]);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.attempts).toEqual([15_000]);
  });

  it("does not schedule anything when the first refusal is not about the network", async () => {
    const test = subject();
    await test.launchRefused("credential-required");

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.vault.retryFailed).not.toHaveBeenCalled();
  });

  it("backs off 15 s, 1, 2, 5, 10 and 15 min, then keeps trying every 15 min", async () => {
    const test = subject();
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(63 * MINUTE);
    expect(test.attempts).toEqual(
      [
        15_000,
        15_000 + MINUTE,
        15_000 + 3 * MINUTE,
        15_000 + 8 * MINUTE,
        15_000 + 18 * MINUTE,
        15_000 + 33 * MINUTE,
        15_000 + 48 * MINUTE,
        15_000 + 63 * MINUTE,
      ].filter((at) => at <= 63 * MINUTE),
    );
  });

  it("counts a failed vault retry as a spent attempt and keeps going", async () => {
    const test = subject(["vault-failed", "active"]);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.attempts).toEqual([15_000, 15_000 + MINUTE]);
  });

  it("restarts the schedule when the Mac wakes", async () => {
    const test = subject();
    await test.launchRefused();
    await vi.advanceTimersByTimeAsync(40 * MINUTE);
    expect(test.attempts).toHaveLength(6);

    test.powerMonitor.emit("resume");
    await vi.advanceTimersByTimeAsync(14_999);
    expect(test.attempts).toHaveLength(6);
    await vi.advanceTimersByTimeAsync(1);
    expect(test.attempts).toHaveLength(7);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(test.attempts).toHaveLength(8);
  });

  it("restarts a pending schedule from the first delay when the Mac wakes", async () => {
    const test = subject();
    await test.launchRefused();
    await vi.advanceTimersByTimeAsync(15_000 + 3 * MINUTE);
    expect(test.attempts).toHaveLength(3);

    test.powerMonitor.emit("resume");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(test.attempts).toHaveLength(4);
    expect(test.attempts.at(-1)).toBe(30_000 + 3 * MINUTE);
  });

  it("does nothing on wake when no sign-in was refused", async () => {
    const test = subject();
    test.powerMonitor.emit("resume");

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.vault.retryFailed).not.toHaveBeenCalled();
  });

  it("closes on shutdown and ignores later wakes", async () => {
    const test = subject();
    await test.launchRefused();
    test.shutdown.abort();

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    test.powerMonitor.emit("resume");
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.vault.retryFailed).not.toHaveBeenCalled();
    expect(test.powerMonitor.listenerCount("resume")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("schedules nothing for a refusal that arrives after shutdown", async () => {
    const test = subject();
    test.shutdown.abort();
    await test.launchRefused();

    expect(vi.getTimerCount()).toBe(0);
  });

  it("passes other credential slots through untouched", async () => {
    const test = subject();
    await expect(
      test.retry.observe("anthropic", async () => {
        throw new CredentialRuntimeRefusal("ownership-unavailable");
      }),
    ).rejects.toBeInstanceOf(CredentialRuntimeRefusal);
    await expect(test.retry.observe("anthropic", async () => "active" as const)).resolves.toBe(
      "active",
    );

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.vault.retryFailed).not.toHaveBeenCalled();
  });
});
