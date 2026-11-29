import { describe, expect, it, onTestFinished, vi } from "vitest";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { rideFileLaps } from "../src/ride-file-laps.js";

const RIDE = {
  activityId: "a".repeat(64),
  providerActivityId: "i199801",
  startS: Date.parse("1998-01-14T06:40:00Z") / 1_000,
};

async function failingDownloads() {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  onTestFinished(async () => {
    await store.close();
  });
  const clock = { nowMs: 884_764_800_000 };
  const failed = vi.fn();
  let gets = 0;
  const laps = rideFileLaps({
    store,
    now: () => clock.nowMs,
    file: {
      read: async () => {
        gets += 1;
        throw new Error("Synthetic download failure.");
      },
    },
    logger: { warn: failed },
  });
  const read = async (open: boolean) => {
    const answer = await laps.read(RIDE, open);
    laps.start(answer.download);
    await vi.waitFor(() => {
      if (failed.mock.calls.length < gets) throw new Error("The download has not failed yet");
    });
    return answer.laps.kind;
  };
  return { clock, read, gets: () => gets };
}

describe("rideFileLaps opens and polls", () => {
  it.each([
    { everyMs: 15_000, forMs: 600_000 },
    { everyMs: 60_000, forMs: 3_600_000 },
  ])(
    "makes one download in all when a poll every $everyMs ms follows a failed read",
    async ({ everyMs, forMs }) => {
      const test = await failingDownloads();

      const answers = [await test.read(true)];
      for (let at = everyMs; at <= forMs; at += everyMs) {
        test.clock.nowMs += everyMs;
        answers.push(await test.read(false));
      }

      expect(answers[0]).toBe("reading");
      expect(new Set(answers.slice(1))).toEqual(new Set(["failed"]));
      expect(test.gets()).toBe(1);
    },
  );

  it("tries a failed read again on the next open, and answers reading", async () => {
    const test = await failingDownloads();

    const first = await test.read(true);
    const polled = await test.read(false);
    test.clock.nowMs += 60_000;
    const reopened = await test.read(true);

    expect([first, polled, reopened]).toEqual(["reading", "failed", "reading"]);
    expect(test.gets()).toBe(2);
  });

  it("makes one download for two opens in quick succession after a failed read", async () => {
    const test = await failingDownloads();

    await test.read(true);
    test.clock.nowMs += 60_000;
    const retried = await test.read(true);
    test.clock.nowMs += 1_000;
    const again = await test.read(true);

    expect([retried, again]).toEqual(["reading", "failed"]);
    expect(test.gets()).toBe(2);
  });

  it("starts the first download on a poll when no read is known, as after a restart", async () => {
    const test = await failingDownloads();

    const polled = await test.read(false);

    expect(polled).toBe("reading");
    expect(test.gets()).toBe(1);
  });
});
