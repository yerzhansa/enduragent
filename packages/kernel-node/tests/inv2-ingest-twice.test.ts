import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DERIVED_TABLES, dumpStore, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { importFilesWithReport } from "../src/ingest/import-files.js";
import { openSqliteStorage } from "../src/sqlite/index.js";

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("INV-2 ingest twice", () => {
  it("keeps dumps byte-identical across repeated ingest", async () => {
    expect(DERIVED_TABLES.join(",")).toBe(
      "metric_snapshot,mean_max_cache,ingest_cluster_state,ingest_dedup_session_state,ingest_dedup_pair_state,ingest_candidate_index,repair_log,stream,swim_length,lap,session,workout",
    );
    dir = mkdtempSync(join(tmpdir(), "fit-inv2-"));
    const store = openSqliteStorage(join(dir, "store.db"));
    try {
      await runMigrations(store, MIGRATIONS);
      const options = {
        inputPaths: [
          resolve("packages/kernel-node/tests/fixtures/ingest/triathlon-multisport.fit"),
        ],
        archiveDir: join(dir, "archive"),
        store,
      };
      const first = await importFilesWithReport(options);
      expect(first.inserts.raw_file).toBe(1);
      const dump1 = await dumpStore(store),
        streams1 = await store.all("SELECT * FROM stream ORDER BY stream_key");
      const second = await importFilesWithReport(options);
      expect(second.inserts).toEqual({ raw_file: 0, source_record: 0 });
      expect(second.files.every((file) => !file.raw_file_inserted && file.archive_deduped)).toBe(
        true,
      );
      expect(await store.all("SELECT * FROM stream ORDER BY stream_key")).toEqual(streams1);
      expect(await store.all("SELECT * FROM repair_log")).toEqual([]);
      expect(await dumpStore(store)).toBe(dump1);
      expect(await store.get("SELECT singleton,ingest_version FROM ingest_metadata")).toEqual({
        singleton: 1,
        ingest_version: 4,
      });
      expect(streams1.length).toBeGreaterThan(0);
    } finally {
      await store.close();
    }
  });

  it("keeps the stored rows when a full rebuild fails", async () => {
    dir = mkdtempSync(join(tmpdir(), "fit-inv2-"));
    const store = openSqliteStorage(join(dir, "store.db"));
    try {
      await runMigrations(store, MIGRATIONS);
      const options = {
        inputPaths: [
          resolve("packages/kernel-node/tests/fixtures/ingest/triathlon-multisport.fit"),
        ],
        archiveDir: join(dir, "archive"),
        store,
      };
      await importFilesWithReport(options);
      await store.run("UPDATE ingest_incremental_state SET initialized=0 WHERE singleton=1");
      const before = await dumpStore(store),
        run = store.run.bind(store);
      store.run = async (sql, params) => {
        if (sql.startsWith("INSERT INTO session")) throw new Error("injected session failure");
        return run(sql, params);
      };
      await expect(importFilesWithReport(options)).rejects.toThrow("injected session failure");
      store.run = run;
      expect(await dumpStore(store)).toBe(before);
      await importFilesWithReport(options);
      expect(await store.get("SELECT count(*) AS n FROM session")).toEqual({ n: 5 });
    } finally {
      await store.close();
    }
  });
});
