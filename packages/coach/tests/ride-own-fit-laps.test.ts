import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { createNodeImportRuntime, importFilesWithReport } from "@enduragent/kernel-node/ingest";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { ownFitLaps } from "../src/plan-calendar-ride-detail.js";

function fixturePath(name: string): string {
  return fileURLToPath(new URL(`../../kernel-node/tests/fixtures/ingest/${name}`, import.meta.url));
}

async function opened() {
  const root = mkdtempSync(join(tmpdir(), "own-fit-laps-"));
  const store = openSqliteStorage(":memory:");
  onTestFinished(async () => {
    await store.close();
    rmSync(root, { recursive: true, force: true });
  });
  await runMigrations(store, MIGRATIONS);
  return { store, archiveDir: join(root, "archive") };
}

async function sessionsOf(store: Awaited<ReturnType<typeof opened>>["store"]) {
  const rows = await store.all(
    "SELECT session_key, (SELECT count(*) FROM lap WHERE lap.session_key = session.session_key) AS laps FROM session ORDER BY start_utc",
  );
  return rows.map((row) => ({ key: String(row.session_key), laps: Number(row.laps) }));
}

describe("ownFitLaps", () => {
  it("trusts the laps of a FIT file the athlete imported", async () => {
    const { store, archiveDir } = await opened();
    await importFilesWithReport({
      inputPaths: [fixturePath("brick-cycling.fit")],
      archiveDir,
      store,
    });
    const address = createHash("sha256")
      .update(readFileSync(fixturePath("brick-cycling.fit")))
      .digest("hex");
    const [session] = await sessionsOf(store);
    const report = await store.get("SELECT cluster_report_json FROM ingest_cluster_state");

    expect(session?.laps).toBe(1);
    expect(
      JSON.parse(String(report?.cluster_report_json)).canonical_sources.filter(
        (source: { readonly concern: string }) => source.concern === "0:lap[]",
      ),
    ).toEqual([{ concern: "0:lap[]", candidate_id: `fit:${address}:0:0`, rank: 400 }]);
    expect(await ownFitLaps(store, session?.key ?? "")).toBe(true);
  });

  it("trusts the laps of every session of an imported multisport FIT file", async () => {
    const { store, archiveDir } = await opened();
    await importFilesWithReport({
      inputPaths: [fixturePath("duathlon-run-bike-run.fit")],
      archiveDir,
      store,
    });
    const sessions = await sessionsOf(store);

    expect(sessions.length).toBeGreaterThan(1);
    for (const session of sessions.filter((row) => row.laps > 0)) {
      expect(await ownFitLaps(store, session.key)).toBe(true);
    }
  });

  it("never trusts the laps of intervals.icu's generated FIT file, though it ranks as a FIT", async () => {
    const { store, archiveDir } = await opened();
    const bytes = new Uint8Array(readFileSync(fixturePath("brick-cycling.fit")));
    const address = createHash("sha256").update(bytes).digest("hex");
    await createNodeImportRuntime({ archiveDir, store }).importBatchWithReport({
      files: [
        {
          input_path: "intervals-icu/i199807.fit",
          bytes,
          ext: "fit",
          source_evidence: {
            container: null,
            entry: {
              source: "intervals-icu",
              lane: "bulk-fit",
              externalId: "i199807",
              artifactKind: "raw_file",
              archiveAddress: address,
              archiveRelPath: `1998/07/${address}.fit`,
              archiveEpochSeconds: 899_553_600,
            },
          },
        },
      ],
      platform_records: [],
    });
    const [session] = await sessionsOf(store);

    expect(session?.laps).toBe(1);
    expect(await ownFitLaps(store, session?.key ?? "")).toBe(false);
  });

  it("never trusts the laps of an imported TCX file, which ranks below intervals.icu", async () => {
    const { store, archiveDir } = await opened();
    await importFilesWithReport({
      inputPaths: [fixturePath("fallback-cycling.tcx")],
      archiveDir,
      store,
    });
    const [session] = await sessionsOf(store);

    expect(session?.laps).toBe(1);
    expect(await ownFitLaps(store, session?.key ?? "")).toBe(false);
  });
});
