import { Buffer } from "node:buffer";
import { readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { rideFileLaps } from "../src/ride-file-laps.js";
import { lapsInFile } from "../src/ride-file-parse.js";
import { lapsOffThread } from "../src/ride-file-thread.js";
import { DATA_BEFORE_DEFINITION_FIT, fitFile, lapFloodFit } from "./helpers/fit-file.js";
import { seedIntervalsActivity } from "./helpers/intervals-activity-record.js";
import { longTcx } from "./helpers/tcx-file.js";

const START_S = Date.parse("1998-01-14T06:40:00Z") / 1_000;
const BRICK_CYCLING_START_S = Date.parse("1998-07-04T20:53:20Z") / 1_000;
const NOW_MS = 884_764_800_000;
const RIDE = {
  activityId: "a".repeat(64),
  providerActivityId: "i199801",
  startS: START_S,
};

async function storeWith(...rides: readonly (typeof RIDE)[]) {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  onTestFinished(async () => {
    await store.close();
  });
  for (const { activityId, providerActivityId, startS } of rides) {
    await seedIntervalsActivity(store, {
      sessionKey: activityId,
      externalId: providerActivityId,
      startS,
      activity: {},
    });
  }
  return store;
}

function fixture(name: string): Uint8Array {
  return new Uint8Array(
    readFileSync(new URL(`../../kernel-node/tests/fixtures/ingest/${name}`, import.meta.url)),
  );
}

function isoOf(epochS: number): string {
  return new Date(epochS * 1_000).toISOString().replace(".000Z", "Z");
}

function commentFlood(): Uint8Array {
  const tcx = `<?xml version="1.0"?><TrainingCenterDatabase><Activities><Activity Sport="Biking"><Id>${isoOf(START_S)}</Id><Lap StartTime="${isoOf(START_S)}"><TotalTimeSeconds>600</TotalTimeSeconds></Lap></Activity></Activities></TrainingCenterDatabase>`;
  const flood = Buffer.alloc(18_000_000 * 7, "<!---->", "latin1");
  return new Uint8Array(gzipSync(Buffer.concat([flood, Buffer.from(tcx)]), { level: 1 }));
}

function longFit(hours: number): Uint8Array {
  const seconds = hours * 3_600;
  return fitFile({
    laps: Array.from({ length: seconds / 600 }, (_, index) => ({
      startS: START_S + index * 600,
      elapsedS: 600,
    })),
    recordOffsetsS: Array.from({ length: seconds }, (_, offset) => offset),
  });
}

function loopWatch() {
  let longestMs = 0;
  let last = performance.now();
  const ticker = setInterval(() => {
    const now = performance.now();
    longestMs = Math.max(longestMs, now - last);
    last = now;
  }, 10);
  onTestFinished(() => clearInterval(ticker));
  return () => longestMs;
}

function lapCount(found: Awaited<ReturnType<typeof lapsOffThread>>): number | string {
  return found.kind === "ride-file" ? found.laps.length : found.kind;
}

describe("lapsOffThread", () => {
  it("reads a FIT, a gzipped FIT and a TCX file as the coach's own reader does", async () => {
    for (const bytes of [
      fixture("brick-cycling.fit"),
      new Uint8Array(gzipSync(fixture("brick-cycling.fit"))),
      fixture("fallback-cycling.tcx"),
      new TextEncoder().encode("not a ride file"),
    ]) {
      expect(await lapsOffThread(bytes, BRICK_CYCLING_START_S)).toEqual(
        await lapsInFile(bytes, BRICK_CYCLING_START_S),
      );
    }
  });

  it.each([
    { kind: "TCX", file: () => new TextEncoder().encode(longTcx(START_S, 48)) },
    {
      kind: "gzipped TCX",
      file: () => new Uint8Array(gzipSync(longTcx(START_S, 48), { level: 1 })),
    },
    { kind: "FIT", file: () => longFit(48) },
  ])(
    "reads the 288 laps of a 48-hour $kind ride in seconds",
    { timeout: 60_000 },
    async ({ file }) => {
      const bytes = file();
      const longestStallMs = loopWatch();

      const started = performance.now();
      const found = await lapsOffThread(bytes, START_S);
      const tookMs = performance.now() - started;

      expect(lapCount(found)).toBe(288);
      expect(tookMs).toBeLessThan(5_000);
      expect(longestStallMs()).toBeLessThan(500);
    },
  );

  it(
    "reads a file whose worker answered in time while the coach was busy past the limit",
    { timeout: 30_000 },
    async () => {
      const found = lapsOffThread(fixture("brick-cycling.fit"), BRICK_CYCLING_START_S, {
        ms: 2_000,
        heapMiB: 256,
      });
      setImmediate(() => {
        const until = performance.now() + 5_000;
        while (performance.now() < until);
      });

      expect(await found).toMatchObject({ kind: "ride-file" });
    },
  );

  it("fails, so the read can be tried again, when the FIT reader throws", async () => {
    await expect(lapsOffThread(DATA_BEFORE_DEFINITION_FIT, START_S)).rejects.toThrow();
  });

  it("leaves the caller's bytes whole", async () => {
    const bytes = fixture("brick-cycling.fit");
    const length = bytes.byteLength;

    await lapsOffThread(bytes, BRICK_CYCLING_START_S);

    expect(bytes.byteLength).toBe(length);
    expect(await lapsInFile(bytes, BRICK_CYCLING_START_S)).toMatchObject({ kind: "ride-file" });
  });

  it("ships its worker next to the coach's bundles", () => {
    const dist = new URL("../dist/", import.meta.url);

    expect(statSync(new URL("ride-file-worker.js", dist)).size).toBeGreaterThan(1_000);
    expect(readFileSync(new URL("enduragent.js", dist), "utf8")).toContain(
      '"./ride-file-worker.js"',
    );
  });
});

describe("rideFileLaps reading two rides at once", () => {
  it(
    "reads one file at a time, and starts the second file's time limit only when its turn comes",
    { timeout: 60_000 },
    async () => {
      const slow = { ...RIDE, activityId: "b".repeat(64), providerActivityId: "i199802" };
      const quick = {
        activityId: "c".repeat(64),
        providerActivityId: "i199803",
        startS: BRICK_CYCLING_START_S,
      };
      const store = await storeWith(slow, quick);
      const files = new Map([
        [slow.providerActivityId, commentFlood()],
        [quick.providerActivityId, fixture("brick-cycling.fit")],
      ]);
      const laps = rideFileLaps({
        store,
        now: () => NOW_MS,
        file: {
          read: async (providerActivityId) => {
            const bytes = files.get(providerActivityId);
            return bytes === undefined ? { kind: "none" } : { kind: "file", bytes };
          },
        },
        parseLimits: { ms: 1_500, heapMiB: 256 },
      });
      const settledOrder: string[] = [];
      const settle = (ride: typeof slow) =>
        vi.waitFor(
          async () => {
            const answer = await laps.read(ride, false);
            if (answer.laps.kind === "reading") throw new Error("The laps are still being read");
            settledOrder.push(ride.providerActivityId);
            return answer.laps;
          },
          { timeout: 30_000, interval: 20 },
        );

      laps.start((await laps.read(slow, true)).download);
      laps.start((await laps.read(quick, true)).download);
      const [slowLaps, quickLaps] = await Promise.all([settle(slow), settle(quick)]);

      expect(slowLaps).toEqual({ kind: "read", readAtMs: NOW_MS, laps: [] });
      expect(quickLaps.kind === "read" ? quickLaps.laps.length : 0).toBeGreaterThan(0);
      expect(settledOrder).toEqual([slow.providerActivityId, quick.providerActivityId]);
    },
  );
});

describe("rideFileLaps and a file it can't read in time", () => {
  it(
    "keeps a crafted FIT that runs its reader out of memory as a file with no laps, stays up, and never asks again",
    { timeout: 60_000 },
    async () => {
      const store = await storeWith(RIDE);
      const crafted = gzipSync(lapFloodFit(1_000_000));
      const warned = vi.fn();
      let gets = 0;
      const laps = rideFileLaps({
        store,
        now: () => NOW_MS,
        file: {
          read: async () => {
            gets += 1;
            return { kind: "file", bytes: new Uint8Array(crafted) };
          },
        },
        logger: { warn: warned },
        parseLimits: { ms: 120_000, heapMiB: 32 },
      });

      const first = await laps.read(RIDE, true);
      laps.start(first.download);
      const settled = await vi.waitFor(
        async () => {
          const answer = await laps.read(RIDE, false);
          if (answer.laps.kind === "reading") throw new Error("The laps are still being read");
          return answer.laps;
        },
        { timeout: 50_000 },
      );
      const reopened = await laps.read(RIDE, true);

      expect(settled).toEqual({ kind: "read", readAtMs: NOW_MS, laps: [] });
      expect(reopened).toEqual({ laps: settled, download: null });
      expect(warned).toHaveBeenCalledWith("ride_file_parse_out_of_memory");
      expect(gets).toBe(1);
    },
  );

  it(
    "keeps a TCX flood that runs past the time limit as a file with no laps, stays up, and never asks again",
    { timeout: 60_000 },
    async () => {
      const store = await storeWith(RIDE);
      const flood = commentFlood();
      const warned = vi.fn();
      let gets = 0;
      const laps = rideFileLaps({
        store,
        now: () => NOW_MS,
        file: {
          read: async () => {
            gets += 1;
            return { kind: "file", bytes: flood };
          },
        },
        logger: { warn: warned },
        parseLimits: { ms: 1_000, heapMiB: 256 },
      });
      const longestStallMs = loopWatch();

      const first = await laps.read(RIDE, true);
      laps.start(first.download);
      const settled = await vi.waitFor(
        async () => {
          const answer = await laps.read(RIDE, false);
          if (answer.laps.kind === "reading") throw new Error("The laps are still being read");
          return answer.laps;
        },
        { timeout: 30_000 },
      );
      const reopened = await laps.read(RIDE, true);

      expect(flood.byteLength).toBeLessThan(1_048_576);
      expect(first.laps).toEqual({ kind: "reading" });
      expect(settled).toEqual({ kind: "read", readAtMs: NOW_MS, laps: [] });
      expect(reopened).toEqual({ laps: settled, download: null });
      expect(warned).toHaveBeenCalledWith("ride_file_parse_timed_out");
      expect(longestStallMs()).toBeLessThan(500);
      expect(gets).toBe(1);
    },
  );
});
