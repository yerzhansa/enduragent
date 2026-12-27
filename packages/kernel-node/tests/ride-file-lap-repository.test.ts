import { describe, expect, it, onTestFinished } from "vitest";
import {
  createRideFileLapRepository,
  createRideIntervalRepository,
  rideFileFieldsKept,
  type RideFileRead,
  type RideRowFields,
} from "@enduragent/kernel/planning";
import { deleteAllDerivedRowsInTransaction } from "@enduragent/kernel/ingest";
import { buildExport, importExport } from "@enduragent/kernel/store/export";
import { dumpStore, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { createSqliteImportSink, webCryptoExportEnv } from "@enduragent/kernel-node/store-export";
import { openSqliteStorage } from "../src/sqlite/index.js";

const RIDE = "a".repeat(64);
const START_S = Date.parse("1998-08-19T06:40:00Z") / 1_000;
const READ_AT_MS = 903_484_800_000;

const READ: RideFileRead = {
  kind: "file",
  readAtMs: READ_AT_MS,
  laps: [
    { startUtc: START_S, elapsedS: 900, timerS: 900 },
    { startUtc: START_S + 900, elapsedS: 660, timerS: 600 },
    { startUtc: START_S + 1_560, elapsedS: 300, timerS: 300 },
  ],
};

const READ_WITH_FIELDS: RideFileRead = {
  kind: "file",
  readAtMs: READ_AT_MS,
  laps: [
    {
      startUtc: START_S,
      elapsedS: 900,
      timerS: 900,
      fields: { avg_power: 163, avg_heart_rate: 136, intensity: "active" },
    },
    {
      startUtc: START_S + 900,
      elapsedS: 660,
      timerS: 600,
      fields: { avg_power: 215, time_in_hr_zone: [0, 120, null], left_right_balance_right: false },
    },
  ],
};

async function opened() {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  onTestFinished(async () => {
    await store.close();
  });
  return store;
}

describe("ride file lap repository", () => {
  it("reads back a ride's lap times in order, and nothing for a ride never read", async () => {
    const store = await opened();
    const laps = createRideFileLapRepository(store);

    await store.transaction(() => laps.save(RIDE, READ));

    expect(await laps.read(RIDE)).toEqual(READ);
    expect(await laps.read("b".repeat(64))).toBeUndefined();
  });

  it("keeps every field of a lap, and marks a read without fields as times only", async () => {
    const store = await opened();
    const laps = createRideFileLapRepository(store);
    const timesOnly = "b".repeat(64);

    await store.transaction(() => laps.save(RIDE, READ_WITH_FIELDS));
    await store.transaction(() => laps.save(timesOnly, READ));

    const kept = await laps.read(RIDE);
    const times = await laps.read(timesOnly);
    expect(kept).toEqual(READ_WITH_FIELDS);
    expect(kept === undefined ? null : rideFileFieldsKept(kept)).toBe(true);
    expect(times).toEqual(READ);
    expect(times === undefined ? null : rideFileFieldsKept(times)).toBe(false);
  });

  it("reads laps stored before fields were kept as times only", async () => {
    const store = await opened();
    await store.run(
      "INSERT INTO ride_file_read (activity_id,read_at_ms,outcome) VALUES (?,?,'file')",
      [RIDE, READ_AT_MS],
    );
    await store.run(
      "INSERT INTO ride_file_lap (activity_id,lap_seq,start_utc,elapsed_s,timer_s) VALUES (?,0,?,900,900)",
      [RIDE, START_S],
    );

    expect(await createRideFileLapRepository(store).read(RIDE)).toEqual({
      kind: "file",
      readAtMs: READ_AT_MS,
      laps: [{ startUtc: START_S, elapsedS: 900, timerS: 900 }],
    });
  });

  it("replaces a times-only read with one that kept the fields", async () => {
    const store = await opened();
    const laps = createRideFileLapRepository(store);
    await store.transaction(() => laps.save(RIDE, READ));

    await store.transaction(() => laps.replace(RIDE, READ_WITH_FIELDS));

    expect(await laps.read(RIDE)).toEqual(READ_WITH_FIELDS);
  });

  it("refuses a lap field it cannot store", async () => {
    const store = await opened();
    const laps = createRideFileLapRepository(store);

    await expect(
      store.transaction(() =>
        laps.save(RIDE, {
          kind: "file",
          readAtMs: READ_AT_MS,
          laps: [{ startUtc: START_S, elapsedS: 1, timerS: 1, fields: { name: "x".repeat(65) } }],
        }),
      ),
    ).rejects.toThrow();
    expect(await laps.read(RIDE)).toBeUndefined();
  });

  it("keeps a ride's intervals, and the newest read replaces the one before", async () => {
    const store = await opened();
    const intervals = createRideIntervalRepository(store);
    const first = [{ type: "WORK", average_watts: 214, average_heartrate: 155 }];
    const second: RideRowFields[] = [
      { type: "WORK", average_watts: 216, average_heartrate: 156 },
      { type: "RECOVERY", average_watts: 125 },
    ];

    expect(await intervals.read(RIDE)).toBeUndefined();
    await store.transaction(() => intervals.save(RIDE, { readAtMs: READ_AT_MS, intervals: first }));
    await store.transaction(() =>
      intervals.save(RIDE, { readAtMs: READ_AT_MS + 1, intervals: second }),
    );

    expect(await intervals.read(RIDE)).toEqual({ readAtMs: READ_AT_MS + 1, intervals: second });
  });

  it("keeps a read with no laps, and keeps the first read when saved again", async () => {
    const store = await opened();
    const laps = createRideFileLapRepository(store);

    await store.transaction(() =>
      laps.save(RIDE, { kind: "file", readAtMs: READ_AT_MS, laps: [] }),
    );
    await store.transaction(() => laps.save(RIDE, READ));

    expect(await laps.read(RIDE)).toEqual({ kind: "file", readAtMs: READ_AT_MS, laps: [] });
  });

  it("keeps a ride with no original file apart from a file with no laps", async () => {
    const store = await opened();
    const laps = createRideFileLapRepository(store);
    const other = "b".repeat(64);

    await store.transaction(() => laps.save(RIDE, { kind: "no-file", readAtMs: READ_AT_MS }));
    await store.transaction(() =>
      laps.save(other, { kind: "file", readAtMs: READ_AT_MS, laps: [] }),
    );

    expect(await laps.read(RIDE)).toEqual({ kind: "no-file", readAtMs: READ_AT_MS });
    expect(await laps.read(other)).toEqual({ kind: "file", readAtMs: READ_AT_MS, laps: [] });
  });

  it("keeps the laps when the derived rides are rebuilt", async () => {
    const store = await opened();
    await store.transaction(() => createRideFileLapRepository(store).save(RIDE, READ));

    await store.transaction(() => deleteAllDerivedRowsInTransaction(store));

    expect(await createRideFileLapRepository(store).read(RIDE)).toEqual(READ);
  });

  it("carries the lap times through an export and an import", async () => {
    const source = await opened();
    const destination = await opened();
    await source.transaction(() => createRideFileLapRepository(source).save(RIDE, READ));
    const built = await buildExport(
      {
        source: {
          readUserVersion: () => source.getUserVersion(),
          readAuthoredTable: (table, { manualOnly }) =>
            source.all(
              `SELECT * FROM "${table}"${manualOnly ? " WHERE provenance = 'manual'" : ""}`,
            ),
        },
        manifest: { listArtifacts: async () => [] },
        ...webCryptoExportEnv,
      },
      {},
    );

    expect(built.tables.find((entry) => entry.table === "ride_file_read")?.count).toBe(1);
    expect(built.tables.find((entry) => entry.table === "ride_file_lap")?.count).toBe(3);
    await importExport(
      {
        sink: createSqliteImportSink(destination),
        presence: { hasArtifact: async () => true },
        targetUserVersion: 50,
        ...webCryptoExportEnv,
      },
      { container: built.container },
    );
    expect(await createRideFileLapRepository(destination).read(RIDE)).toEqual(READ);
    expect(await dumpStore(destination)).toBe(await dumpStore(source));
  });
});
