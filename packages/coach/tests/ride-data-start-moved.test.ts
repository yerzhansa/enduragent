import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IntervalsClient } from "intervals-icu-api";
import { describe, expect, it, onTestFinished } from "vitest";
import { createArchiveManager } from "@enduragent/kernel-node/archive";
import { nodeFileSystem } from "@enduragent/kernel-node/filesystem";
import { createNodeCrypto } from "@enduragent/kernel-node/ingest";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createCanonicalActivityReader } from "@enduragent/kernel/store";
import { runReferenceCapture, type ReferenceCaptureRun } from "../src/capture.js";
import { checkTargetOf, readRideData } from "../src/plan-calendar-ride-data.js";
import { createIcuRideFilePort } from "../src/ride-file-icu.js";
import { RIDE_FILE_WAIT_MS, rideFileStreams } from "../src/ride-file-streams.js";

const STREAMS = [
  { type: "time", data: [0, 1, 2, 3] },
  { type: "watts", data: [150, 152, 154, 151] },
  { type: "heartrate", data: [120, 121, 122, 123] },
];
const OFFSETS = [0, 1, 2, 3];

interface Start {
  readonly start_date: string;
  readonly start_date_local: string;
}

const START = {
  morning: { start_date: "1998-07-04T07:00:00Z", start_date_local: "1998-07-04T07:00:00" },
  corrected: { start_date: "1998-07-04T07:30:00Z", start_date_local: "1998-07-04T07:30:00" },
  julyNight: { start_date: "1998-07-31T23:30:00Z", start_date_local: "1998-07-31T23:30:00" },
  augustNight: { start_date: "1998-08-01T00:30:00Z", start_date_local: "1998-08-01T00:30:00" },
} as const satisfies Record<string, Start>;

type Store = ReturnType<typeof openSqliteStorage>;

const epochOf = (start: Start): number => Date.parse(start.start_date) / 1_000;

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function uuidOf(index: number): string {
  return `12345678-1234-4123-8123-${index.toString(16).padStart(12, "0")}`;
}

async function harness(nowIso: string) {
  const root = await mkdtemp(join(tmpdir(), "ride-data-start-moved-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const now = new Date(nowIso);
  const upstream: { start: Start; streams: boolean } = { start: START.morning, streams: true };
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
    if (url.includes("/wellness?")) return json([{ id: nowIso.slice(0, 10), restingHR: 50 }]);
    return json({ sportSettings: [] });
  };
  const captures: string[] = [];
  let monotonic = 0;
  const capture = (replacesCaptureId = captures.at(-1)): Promise<ReferenceCaptureRun> => {
    const uuid = uuidOf(captures.length + 1);
    captures.push(uuid);
    return runReferenceCapture(
      {
        env: { ENDURAGENT_HOME: root },
        apiKey: "synthetic-key",
        athleteId: "synthetic-athlete",
        calendarTimeZone: "UTC",
        reviewedOn: nowIso.slice(0, 10),
        baseFetch,
        ...(replacesCaptureId === undefined
          ? { reason: "initial" as const }
          : { reason: "provider-refresh" as const, replacesCaptureId }),
      },
      {
        wallClock: () => now,
        monotonicNow: () => (monotonic += 250),
        sleep: async () => {},
        uuid: () => uuid,
      },
    );
  };
  const archiveRoot = join(root, "archive");
  const withStore = async <T>(use: (store: Store) => Promise<T>): Promise<T> => {
    const store = openSqliteStorage(join(root, "store", "store.db"));
    try {
      return await use(store);
    } finally {
      await store.close();
    }
  };
  const rideFile = (store: Store, activityId: string, startS: number): Promise<void> => {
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
    return rideFileStreams({
      store,
      file: createIcuRideFilePort(() => client, archive),
      now: () => now.getTime(),
    }).check({ activityId, providerActivityId: "42", startS });
  };
  const replayAll = async (): Promise<void> => {
    for (const replaced of captures.slice()) await capture(replaced);
  };
  return { upstream, capture, archiveRoot, withStore, rideFile, replayAll };
}

async function rideOf(store: Store): Promise<{ activityId: string; startS: number }> {
  const row = await store.get(
    "SELECT session_key FROM source_record WHERE source = 'intervals-icu' AND external_id = '42'",
  );
  const activityId = String(row?.session_key);
  const activity = await createCanonicalActivityReader(store).getActivity({ id: activityId });
  if (activity === undefined) throw new Error("ride is not in the canonical store");
  return { activityId, startS: activity.startEpochSeconds };
}

async function streamsRows(store: Store) {
  return store.all(
    `SELECT r.revision_id, a.archive_rel_path, a.archive_epoch_s AS archive_epoch_seconds
FROM source_record AS sr
JOIN source_record_revision AS r ON r.source_record_id = sr.id
JOIN source_artifact AS a ON a.artifact_key = r.artifact_key
WHERE sr.source = 'intervals-icu' AND sr.external_id = 'streams:42'
ORDER BY a.archive_epoch_s`,
  );
}

function offsetsOf(samples: readonly { offsetS: number }[] | null): number[] | null {
  return samples === null ? null : samples.map((sample) => sample.offsetS);
}

describe("ride data after intervals.icu moves an activity's start time", () => {
  it("lines power and heart rate up with the edited start", async () => {
    const { upstream, capture, withStore } = await harness("1998-07-05T12:00:00.000Z");
    await capture();
    upstream.start = START.corrected;
    await capture();

    await withStore(async (store) => {
      const ride = await rideOf(store);
      expect(ride.startS).toBe(epochOf(START.corrected));
      const data = await readRideData(store, ride.activityId, "42");
      expect(offsetsOf(data.samples(ride.startS))).toEqual(OFFSETS);
      expect(data.records).toEqual([
        { id: "42", startS: epochOf(START.corrected), typedIn: false },
      ]);
    });
  });

  it("counts the ride-file wait and archives the ride file from the edited start across a month", async () => {
    const { upstream, capture, withStore, rideFile, archiveRoot, replayAll } = await harness(
      "1998-08-02T12:00:00.000Z",
    );
    upstream.start = START.julyNight;
    upstream.streams = false;
    await capture();
    upstream.start = START.augustNight;
    await capture();

    const fileStart = await withStore(async (store) => {
      const ride = await rideOf(store);
      const data = await readRideData(store, ride.activityId, "42");
      expect(data.file).toBe("waiting");
      expect.soft(data.waitEndsAtMs).toBe(epochOf(START.augustNight) * 1_000 + RIDE_FILE_WAIT_MS);
      const target = checkTargetOf(data);
      expect.soft(target).toMatchObject({ id: "42", startS: epochOf(START.augustNight) });
      upstream.streams = true;
      await rideFile(store, ride.activityId, target!.startS);
      const [landed, ...extra] = await streamsRows(store);
      expect(extra).toEqual([]);
      expect.soft(landed).toMatchObject({
        archive_epoch_seconds: epochOf(START.augustNight),
        archive_rel_path: expect.stringMatching(/^1998\/08\//),
      });
      await access(join(archiveRoot, String(landed?.archive_rel_path)));
      expect(
        offsetsOf((await readRideData(store, ride.activityId, "42")).samples(ride.startS)),
      ).toEqual(OFFSETS);
      return target!.startS;
    });

    await capture();
    await withStore(async (store) => {
      const rows = await streamsRows(store);
      expect(rows.map((row) => row.archive_epoch_seconds)).toEqual([fileStart]);
    });
    await replayAll();
  });

  it("keeps a ride file archived at the first start readable after the start is edited", async () => {
    const { upstream, capture, withStore, rideFile, archiveRoot, replayAll } = await harness(
      "1998-07-05T12:00:00.000Z",
    );
    upstream.streams = false;
    await capture();
    await withStore(async (store) => {
      const ride = await rideOf(store);
      const target = checkTargetOf(await readRideData(store, ride.activityId, "42"));
      expect(target?.startS).toBe(epochOf(START.morning));
      upstream.streams = true;
      await rideFile(store, ride.activityId, target!.startS);
    });
    upstream.start = START.corrected;
    await capture();

    await withStore(async (store) => {
      const ride = await rideOf(store);
      const data = await readRideData(store, ride.activityId, "42");
      expect(offsetsOf(data.samples(ride.startS))).toEqual(OFFSETS);
      const rows = await streamsRows(store);
      expect(rows.map((row) => row.archive_epoch_seconds)).toEqual([
        epochOf(START.morning),
        epochOf(START.corrected),
      ]);
      for (const row of rows) await access(join(archiveRoot, String(row.archive_rel_path)));
    });
    await replayAll();
  });

  it("reads streams a ride-file check archived at the stale start after the edit", async () => {
    const { upstream, capture, withStore, rideFile, replayAll } = await harness(
      "1998-08-02T12:00:00.000Z",
    );
    upstream.start = START.julyNight;
    upstream.streams = false;
    await capture();
    upstream.start = START.augustNight;
    await capture();
    await withStore(async (store) => {
      const ride = await rideOf(store);
      upstream.streams = true;
      await rideFile(store, ride.activityId, epochOf(START.julyNight));
      const data = await readRideData(store, ride.activityId, "42");
      expect(data.file).toBe("arrived");
      expect(offsetsOf(data.samples(ride.startS))).toEqual(OFFSETS);
    });
    await capture();
    await withStore(async (store) => {
      const ride = await rideOf(store);
      const data = await readRideData(store, ride.activityId, "42");
      expect(offsetsOf(data.samples(ride.startS))).toEqual(OFFSETS);
    });
    await replayAll();
  });

  it("restores the first alignment and wait when the start moves back", async () => {
    const { upstream, capture, withStore } = await harness("1998-07-05T12:00:00.000Z");
    upstream.streams = false;
    await capture();
    upstream.start = START.corrected;
    await capture();
    upstream.start = START.morning;
    await capture();

    await withStore(async (store) => {
      const ride = await rideOf(store);
      expect(ride.startS).toBe(epochOf(START.morning));
      const data = await readRideData(store, ride.activityId, "42");
      expect(data.waitEndsAtMs).toBe(epochOf(START.morning) * 1_000 + RIDE_FILE_WAIT_MS);
      expect(checkTargetOf(data)?.startS).toBe(epochOf(START.morning));
    });
    upstream.streams = true;
    await capture();
    await withStore(async (store) => {
      const ride = await rideOf(store);
      const data = await readRideData(store, ride.activityId, "42");
      expect(offsetsOf(data.samples(ride.startS))).toEqual(OFFSETS);
    });
  });

  it("leaves a ride whose start was never edited exactly as before", async () => {
    const { upstream, capture, withStore, rideFile } = await harness("1998-07-05T12:00:00.000Z");
    upstream.streams = false;
    await capture();

    await withStore(async (store) => {
      const ride = await rideOf(store);
      expect(ride.startS).toBe(epochOf(START.morning));
      const data = await readRideData(store, ride.activityId, "42");
      expect(data.records).toEqual([{ id: "42", startS: epochOf(START.morning), typedIn: false }]);
      expect(data.waitEndsAtMs).toBe(epochOf(START.morning) * 1_000 + RIDE_FILE_WAIT_MS);
      const target = checkTargetOf(data);
      expect(target?.startS).toBe(epochOf(START.morning));
      upstream.streams = true;
      await rideFile(store, ride.activityId, target!.startS);
      const activity = await store.get(
        `SELECT sr.id, c.revision_id FROM source_record AS sr
JOIN source_record_current AS c ON c.source_record_id = sr.id
WHERE sr.source = 'intervals-icu' AND sr.external_id = '42'`,
      );
      expect(activity?.revision_id).toBe(activity?.id);
      const rows = await streamsRows(store);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        archive_epoch_seconds: epochOf(START.morning),
        archive_rel_path: expect.stringMatching(/^1998\/07\//),
      });
      expect(
        offsetsOf((await readRideData(store, ride.activityId, "42")).samples(ride.startS)),
      ).toEqual(OFFSETS);
    });
  });
});
