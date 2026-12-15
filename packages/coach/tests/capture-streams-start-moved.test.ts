import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IntervalsClient } from "intervals-icu-api";
import { describe, expect, it, onTestFinished } from "vitest";
import { createArchiveManager } from "@enduragent/kernel-node/archive";
import { nodeFileSystem } from "@enduragent/kernel-node/filesystem";
import { createNodeCrypto } from "@enduragent/kernel-node/ingest";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { runReferenceCapture, type ReferenceCaptureRun } from "../src/capture.js";
import { readRideData } from "../src/plan-calendar-ride-data.js";
import { createIcuRideFilePort } from "../src/ride-file-icu.js";
import { rideFileStreams } from "../src/ride-file-streams.js";

const NOW = new Date("1998-07-03T12:00:00.000Z");
const FIRST = "12345678-1234-4123-8123-123456789abc";
const SECOND = "87654321-4321-4321-8321-cba987654321";
const STREAMS = [
  { type: "time", data: [0, 1, 2, 3] },
  { type: "watts", data: [150, 152, 154, 151] },
  { type: "heartrate", data: [120, 121, 122, 123] },
];

const STARTS = {
  june: { start_date: "1998-06-30T23:30:00Z", start_date_local: "1998-07-01T01:30:00" },
  julyEarly: { start_date: "1998-07-01T00:30:00Z", start_date_local: "1998-07-01T02:30:00" },
  julyLate: { start_date: "1998-07-01T06:00:00Z", start_date_local: "1998-07-01T08:00:00" },
} as const;
type Start = (typeof STARTS)[keyof typeof STARTS];

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function harness() {
  const root = await mkdtemp(join(tmpdir(), "capture-streams-start-moved-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const upstream: { start: Start; streams: boolean } = { start: STARTS.june, streams: true };
  const baseFetch: typeof globalThis.fetch = async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("/streams.json")) {
      return upstream.streams ? json(STREAMS) : json({ error: "not found" }, 404);
    }
    if (url.includes("/activities?")) {
      return json([
        {
          id: 42,
          type: "Ride",
          ...upstream.start,
          moving_time: 3600,
          elapsed_time: 3700,
          distance: 40_000,
        },
      ]);
    }
    if (url.includes("/wellness?")) return json([{ id: "1998-07-01", restingHR: 50 }]);
    return json({ sportSettings: [] });
  };
  let monotonic = 0;
  const capture = (uuid: string, replacesCaptureId?: string): Promise<ReferenceCaptureRun> =>
    runReferenceCapture(
      {
        env: { ENDURAGENT_HOME: root },
        apiKey: "synthetic-key",
        athleteId: "synthetic-athlete",
        calendarTimeZone: "UTC",
        reviewedOn: "1998-07-03",
        baseFetch,
        ...(replacesCaptureId === undefined
          ? { reason: "initial" as const }
          : { reason: "provider-refresh" as const, replacesCaptureId }),
      },
      {
        wallClock: () => NOW,
        monotonicNow: () => (monotonic += 250),
        sleep: async () => {},
        uuid: () => uuid,
      },
    );
  const archiveRoot = join(root, "archive");
  const storePath = join(root, "store", "store.db");
  return { root, upstream, capture, archiveRoot, storePath, baseFetch };
}

function streamRecord(run: ReferenceCaptureRun) {
  const [record] = run.manifest.records.streams;
  if (record === undefined) throw new Error("capture has no streams record");
  return record;
}

describe("capture after intervals.icu moves an activity's start time", () => {
  it.each([
    { name: "within the same month", from: STARTS.julyEarly, to: STARTS.julyLate },
    { name: "across a month boundary", from: STARTS.june, to: STARTS.julyEarly },
  ])(
    "lands the unchanged streams $name and keeps both captures replayable",
    async ({ from, to }) => {
      const { upstream, capture, archiveRoot } = await harness();
      upstream.start = from;
      const first = await capture(FIRST);
      upstream.start = to;

      const second = await capture(SECOND, FIRST);

      const before = streamRecord(first);
      const after = streamRecord(second);
      expect(after.external_id).toBe("streams:42");
      expect(after.snapshot.address).toBe(before.snapshot.address);
      expect(after.snapshot.rel_path.slice(0, 8)).toBe(
        `${to.start_date.slice(0, 7).replace("-", "/")}/`,
      );
      expect(after.store_evidence.artifact_key).not.toBe(before.store_evidence.artifact_key);
      expect(after.store_evidence.current_revision?.source_record_id).toBe(
        before.store_evidence.current_revision?.source_record_id,
      );
      for (const record of [before, after]) {
        await access(join(archiveRoot, record.snapshot.rel_path));
      }

      for (const replaced of [FIRST, SECOND]) {
        await expect(
          capture(`${replaced.slice(0, -1)}${replaced === FIRST ? "d" : "e"}`, replaced),
        ).resolves.toMatchObject({ manifest: { records: { streams: [after] } } });
      }
    },
  );

  it("lands capture streams after ride-file landed them at the activity's first start", async () => {
    const { upstream, capture, archiveRoot, storePath, baseFetch } = await harness();
    upstream.start = STARTS.june;
    upstream.streams = false;
    await capture(FIRST);

    const store = openSqliteStorage(storePath);
    try {
      const session = await store.get(
        "SELECT session_key FROM source_record WHERE source = 'intervals-icu' AND external_id = '42'",
      );
      const activityId = String(session?.session_key);
      const [record] = (await readRideData(store, activityId, "42")).records;
      expect(record).toMatchObject({
        id: "42",
        startS: Date.parse(STARTS.june.start_date) / 1_000,
      });
      upstream.streams = true;
      const client = new IntervalsClient({
        apiKey: "synthetic-key",
        athleteId: "synthetic-athlete",
        retry: { maxAttempts: 1 },
        fetch: baseFetch,
      });
      const archive = createArchiveManager({
        archiveRoot,
        crypto: createNodeCrypto(),
        fs: nodeFileSystem(),
      });
      await rideFileStreams({
        store,
        file: createIcuRideFilePort(() => client, archive),
        now: () => NOW.getTime(),
      }).check({ activityId, providerActivityId: "42", startS: record!.startS });
      expect(
        await store.get(
          `SELECT a.archive_rel_path FROM source_record AS sr
JOIN source_artifact AS a ON a.artifact_key = sr.artifact_key
WHERE sr.external_id = 'streams:42'`,
        ),
      ).toMatchObject({ archive_rel_path: expect.stringMatching(/^1998\/06\//) });
    } finally {
      await store.close();
    }
    upstream.start = STARTS.julyEarly;

    const second = await capture(SECOND, FIRST);

    const after = streamRecord(second);
    expect(after.snapshot.rel_path).toMatch(/^1998\/07\//);
    await access(join(archiveRoot, after.snapshot.rel_path));
    await expect(capture("87654321-4321-4321-8321-cba98765432e", SECOND)).resolves.toMatchObject({
      manifest: { records: { streams: [after] } },
    });
  });
});
