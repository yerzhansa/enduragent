import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoachClientCallTimeoutError } from "@enduragent/coach-client";
import { CredentialRuntimeRefusal } from "../src/main/credential-vault.js";
import { createIntervalsSignInRetry } from "../src/main/intervals-sign-in-retry.js";

const KEY = "intervals-oauth:synthetic-token";

type Outcome =
  | "active"
  | "ownership-unavailable"
  | "busy-replying"
  | "call-timed-out"
  | "nothing-saved"
  | "credential-required"
  | "coach-not-ready"
  | "vault-failed";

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
      await retry.observe("intervals-icu", KEY, () => reapply(outcome)).catch(() => undefined);
    }),
  };
  const check = vi.fn(async () => undefined);
  const settled = vi.fn();
  const retry = createIntervalsSignInRetry(
    { vault, net: { isOnline: () => online }, powerMonitor, check, onSettled: settled },
    shutdown.signal,
  );
  return {
    retry,
    check,
    settled,
    vault,
    attempts,
    powerMonitor,
    shutdown,
    setOnline(next: boolean) {
      online = next;
    },
    async launchRefused(reason: Outcome = "ownership-unavailable") {
      await expect(retry.observe("intervals-icu", KEY, () => reapply(reason))).rejects.toThrow();
    },
    async anotherPartSends(outcome: Outcome) {
      await retry.observe("intervals-icu", KEY, () => reapply(outcome)).catch(() => undefined);
    },
    async firstSendRefused(reason: Outcome) {
      await expect(
        retry.observeFirstSend("intervals-icu", () => reapply(reason)),
      ).rejects.toThrow();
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

  it("keeps the slow schedule when one of its attempts meets a reply", async () => {
    const test = subject(["busy-replying", "active"]);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(15_000);
    expect(test.retry.waitsForReply()).toBe(false);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.attempts).toEqual([15_000, 15_000 + MINUTE]);
  });

  it("asks the vault only for the intervals.icu sign-in", async () => {
    const test = subject(["active"]);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(15_000);
    expect(test.vault.retryFailed).toHaveBeenCalledExactlyOnceWith("intervals-icu");
  });

  it("reports an attempt that works, and no attempt that fails", async () => {
    const test = subject(["ownership-unavailable", "coach-not-ready", "active"]);
    await test.launchRefused();

    await vi.advanceTimersByTimeAsync(15_000 + MINUTE);
    expect(test.settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.settled).toHaveBeenCalledOnce();
  });

  it("reports a sign-in that another part of the app sends and that works before the next attempt", async () => {
    const test = subject();
    await test.launchRefused();
    await test.anotherPartSends("ownership-unavailable");
    expect(test.settled).not.toHaveBeenCalled();
    await test.anotherPartSends("active");

    expect(test.settled).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.attempts).toEqual([]);
  });

  it("reports nothing when the first send at the app start works", async () => {
    const test = subject();
    await test.anotherPartSends("active");
    expect(test.settled).not.toHaveBeenCalled();
  });

  describe("when the sign-in meets a reply", () => {
    it.each(["busy-replying", "call-timed-out"] as const)(
      "tries again every 5 seconds after %s until it works, and then reports it once",
      async (reason) => {
        const test = subject([...Array.from({ length: 40 }, () => reason), "active"]);
        expect(test.retry.waitsForReply()).toBe(false);
        await test.launchRefused(reason);

        await vi.advanceTimersByTimeAsync(204_999);
        expect(test.retry.waitsForReply()).toBe(true);
        expect(test.settled).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(test.retry.waitsForReply()).toBe(false);
        expect(test.settled).toHaveBeenCalledOnce();

        await vi.advanceTimersByTimeAsync(60 * MINUTE);
        expect(test.attempts).toEqual(
          Array.from({ length: 41 }, (_, index) => (index + 1) * 5_000),
        );
      },
    );

    it("ends the wait where the athlete sees it when the reply has ended and the key still fails", async () => {
      const test = subject(["busy-replying", "ownership-unavailable", "busy-replying", "active"]);
      await test.launchRefused("busy-replying");

      await vi.advanceTimersByTimeAsync(10_000);
      expect(test.retry.waitsForReply()).toBe(false);
      expect(test.settled).toHaveBeenCalledOnce();

      await vi.advanceTimersByTimeAsync(15_000);
      expect(test.retry.waitsForReply(), "a later reply does not start the wait again").toBe(false);
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(test.attempts).toEqual([5_000, 10_000, 25_000, 25_000 + MINUTE]);
      expect(test.settled, "the attempt that works is reported too").toHaveBeenCalledTimes(2);
    });

    it("ends the wait where the athlete sees it after 10 minutes of one reply", async () => {
      const test = subject(Array.from({ length: 200 }, () => "busy-replying" as const));
      await test.launchRefused("busy-replying");

      await vi.advanceTimersByTimeAsync(10 * MINUTE - 1);
      expect(test.retry.waitsForReply()).toBe(true);
      expect(test.settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(test.retry.waitsForReply()).toBe(false);
      expect(test.settled).toHaveBeenCalledOnce();
      expect(test.attempts).toHaveLength(120);

      await vi.advanceTimersByTimeAsync(15_000 + MINUTE);
      expect(test.attempts.slice(120)).toEqual([
        10 * MINUTE + 15_000,
        10 * MINUTE + 15_000 + MINUTE,
      ]);
      expect(test.retry.waitsForReply()).toBe(false);
      expect(test.settled).toHaveBeenCalledOnce();
    });

    it("waits again when the athlete asks for a retry after the wait has ended", async () => {
      const test = subject(["ownership-unavailable"]);
      await test.launchRefused("busy-replying");
      await vi.advanceTimersByTimeAsync(5_000);
      expect(test.retry.waitsForReply()).toBe(false);

      await test.launchRefused("busy-replying");
      expect(test.retry.waitsForReply()).toBe(true);
    });

    it.each(["credential-required", "nothing-saved"] as const)(
      "ends the wait and all attempts after %s",
      async (outcome) => {
        const test = subject([outcome]);
        await test.launchRefused("busy-replying");

        await vi.advanceTimersByTimeAsync(60 * MINUTE);
        expect(test.retry.waitsForReply()).toBe(false);
        expect(test.settled).toHaveBeenCalledOnce();
        expect(test.attempts).toEqual([5_000]);
      },
    );

    it("asks the coach also when the computer is offline, because the coach is on it", async () => {
      const test = subject(["busy-replying", "active"]);
      test.setOnline(false);
      await test.launchRefused("busy-replying");

      await vi.advanceTimersByTimeAsync(60 * MINUTE);
      expect(test.attempts).toEqual([5_000, 10_000]);
    });

    it("goes on waiting until the vault has stored the result of an attempt", async () => {
      const test = subject();
      await test.launchRefused("busy-replying");
      let stored = (): void => undefined;
      test.vault.retryFailed.mockImplementationOnce(async () => {
        await test.retry.observe("intervals-icu", KEY, async () => "active");
        await new Promise<void>((done) => (stored = done));
      });

      await vi.advanceTimersByTimeAsync(5_000);
      expect(test.retry.waitsForReply()).toBe(true);
      expect(test.settled).not.toHaveBeenCalled();

      stored();
      await vi.advanceTimersByTimeAsync(0);
      expect(test.retry.waitsForReply()).toBe(false);
      expect(test.settled).toHaveBeenCalledOnce();
    });

    it("starts the 10 minutes again when the Mac wakes", async () => {
      const test = subject(Array.from({ length: 300 }, () => "busy-replying" as const));
      await test.launchRefused("busy-replying");
      await vi.advanceTimersByTimeAsync(9 * MINUTE);

      test.powerMonitor.emit("resume");
      await vi.advanceTimersByTimeAsync(10 * MINUTE - 1);
      expect(test.retry.waitsForReply()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(test.retry.waitsForReply()).toBe(false);
    });

    it.each([
      ["works", "active", 1],
      ["fails for another reason", "ownership-unavailable", 1],
      ["meets the reply too", "busy-replying", 0],
    ] as const)(
      "reports the end of the wait when another part of the app sends the sign-in and it %s",
      async (_name, outcome, reports) => {
        const test = subject(["busy-replying"]);
        await test.launchRefused("busy-replying");
        await vi.advanceTimersByTimeAsync(5_000);

        await test.anotherPartSends(outcome);
        expect(test.retry.waitsForReply()).toBe(reports === 0);
        expect(test.settled).toHaveBeenCalledTimes(reports);
      },
    );

    it("does not report a send after a coach restart, because the new coach is not in use yet", async () => {
      const test = subject();
      await test.launchRefused("busy-replying");
      await test.retry.observeFirstSend("intervals-icu", async () => undefined);

      expect(test.retry.waitsForReply()).toBe(false);
      expect(test.settled).not.toHaveBeenCalled();
    });

    it("leaves nothing behind at shutdown", async () => {
      const test = subject();
      await test.launchRefused("busy-replying");

      test.shutdown.abort();
      expect(test.retry.waitsForReply()).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("the first send of a sign-in", () => {
    it("is tried again after 5 seconds when it met a reply", async () => {
      const test = subject(["active"]);
      await test.firstSendRefused("busy-replying");

      expect(test.retry.waitsForReply()).toBe(true);
      await vi.advanceTimersByTimeAsync(60 * MINUTE);
      expect(test.attempts).toEqual([5_000]);
    });

    it("drops the planned retry of an older sign-in when it works", async () => {
      const test = subject();
      await test.launchRefused();
      await test.retry.observeFirstSend("intervals-icu", async () => undefined);

      await vi.advanceTimersByTimeAsync(60 * MINUTE);
      expect(test.attempts).toEqual([]);
    });

    it("keeps the planned retry of the older sign-in when it is refused for good", async () => {
      const test = subject(["active"]);
      await test.launchRefused();
      await test.firstSendRefused("credential-required");

      await vi.advanceTimersByTimeAsync(60 * MINUTE);
      expect(test.attempts).toEqual([15_000]);
    });

    it("starts its own wait while an attempt for the older sign-in runs", async () => {
      const test = subject();
      await test.launchRefused();
      let end = (): void => undefined;
      test.vault.retryFailed.mockImplementationOnce(
        () => new Promise<void>((done) => (end = done)),
      );
      await vi.advanceTimersByTimeAsync(15_000);

      await test.firstSendRefused("busy-replying");
      end();
      await vi.advanceTimersByTimeAsync(4_999);
      expect(test.retry.waitsForReply()).toBe(true);
      expect(test.vault.retryFailed).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(test.vault.retryFailed).toHaveBeenCalledTimes(2);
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

  it("never checks another key at intervals.icu, also while a sign-in waits", async () => {
    const test = subject();
    await test.launchRefused("busy-replying");
    const refused = () => Promise.reject(new CredentialRuntimeRefusal("ownership-unavailable"));

    await expect(test.retry.observe("anthropic", "synthetic-ai-key", refused)).rejects.toThrow();
    expect(test.check).not.toHaveBeenCalled();
    await expect(test.retry.observe("intervals-icu", KEY, refused)).rejects.toThrow();
    expect(test.check).toHaveBeenCalledExactlyOnceWith(KEY, test.shutdown.signal);
  });

  it("passes other credential slots through untouched", async () => {
    const test = subject();
    await expect(
      test.retry.observe("anthropic", KEY, async () => {
        throw new CredentialRuntimeRefusal("ownership-unavailable");
      }),
    ).rejects.toBeInstanceOf(CredentialRuntimeRefusal);
    await expect(test.retry.observe("anthropic", KEY, async () => "active" as const)).resolves.toBe(
      "active",
    );

    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(test.vault.retryFailed).not.toHaveBeenCalled();
  });
});
