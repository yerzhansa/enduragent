import { describe, expect, it, onTestFinished } from "vitest";
import { createRideFileLapRepository, type RideFileRead } from "@enduragent/kernel/planning";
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
        targetUserVersion: 48,
        ...webCryptoExportEnv,
      },
      { container: built.container },
    );
    expect(await createRideFileLapRepository(destination).read(RIDE)).toEqual(READ);
    expect(await dumpStore(destination)).toBe(await dumpStore(source));
  });
});
