import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  settleRideStateInTransaction,
  type ConcernValue,
  type PlatformImportArtifact,
} from "@enduragent/kernel/ingest";
import {
  dumpStore,
  runMigrations,
  sortKeys,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { createNodeImportRuntime } from "../src/ingest/import-files.js";
import { openSqliteStorage } from "../src/sqlite/index.js";

const WINDOW = { source: "intervals-icu", oldest: "1998-04-25", newest: "1998-07-18" } as const;
const RETIRED_AT_MS = Date.parse("1998-07-18T12:00:00.000Z");

describe("rides missing from a fully fetched intervals.icu window", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  async function fresh() {
    const root = mkdtempSync(join(tmpdir(), "upstream-retirement-"));
    roots.push(root);
    const store: SqlStore & MigratorStore = openSqliteStorage(join(root, "store.db"));
    await runMigrations(store, MIGRATIONS);
    const runtime = createNodeImportRuntime({ archiveDir: join(root, "archive"), store });
    async function ride(
      id: string,
      date: string,
      { sport = "cycling", at = "06:00", seconds = 3_600 } = {},
    ): Promise<PlatformImportArtifact> {
      const start = Date.parse(`${date}T${at}:00Z`) / 1_000;
      const activity = {
        id,
        name: `Synthetic ride ${id}`,
        type: sport === "cycling" ? "Ride" : "Run",
      };
      const archive = await runtime.archive.writeSnapshot(activity, { epochSeconds: start });
      const concerns: Record<string, ConcernValue> = {
        "session.sport": sport,
        "session.start_utc": start,
        "session.local_date_key": Number(date.replaceAll("-", "")),
        "session.elapsed_s": seconds,
        "session.distance_m": 30_000,
        "session.is_transition": false,
        "session.summary_json": JSON.stringify(sortKeys(activity)),
        "stream:time": { timestamps: [start, start + seconds], values: [start, start + seconds] },
      };
      return {
        source: "intervals-icu",
        activity_id: id,
        activity,
        dedup: {
          sport_family: sport,
          is_transition: false,
          start_utc: start,
          duration_s: seconds,
          distance_m: 30_000,
        },
        concerns,
        raw_snapshot_address: archive.address,
        raw_snapshot_rel_path: archive.relPath,
        sourceEvidence: {
          source: "intervals-icu",
          lane: "activities",
          externalId: id,
          archiveInstant: { epochSeconds: start },
          archive,
          normalizedActivityJson: canonicalJson(activity),
        },
      };
    }
    async function shown(): Promise<string[]> {
      return (
        await store.all(`SELECT sr.external_id FROM source_record sr
JOIN session s ON s.session_key = sr.session_key
WHERE sr.source = 'intervals-icu'
ORDER BY sr.external_id`)
      ).map((row) => String(row.external_id));
    }
    async function sessions(): Promise<number> {
      return Number((await store.get("SELECT COUNT(*) AS n FROM session"))?.n);
    }
    async function sessionOf(id: string): Promise<string | null> {
      const row = await store.get(
        "SELECT session_key FROM source_record WHERE source='intervals-icu' AND external_id=?",
        [id],
      );
      return typeof row?.session_key === "string" ? row.session_key : null;
    }
    async function review(activityId: string, note: string): Promise<void> {
      await store.run(
        "INSERT INTO activity_review (activity_id, verdict_state, replies, note, note_saved_at_ms, updated_at_ms) VALUES (?, 'not-written', 0, ?, 1, 1)",
        [activityId, note],
      );
      await store.run(
        "INSERT INTO ride_stream_check (activity_id, waited_at_ms, answered_at_ms) VALUES (?, 1, NULL)",
        [activityId],
      );
    }
    async function reviews(): Promise<readonly { activity_id: string; note: string }[]> {
      return (await store.all("SELECT activity_id, note FROM activity_review ORDER BY note")).map(
        (row) => ({ activity_id: String(row.activity_id), note: String(row.note) }),
      );
    }
    async function streamChecks(): Promise<number> {
      return Number((await store.get("SELECT COUNT(*) AS n FROM ride_stream_check"))?.n);
    }
    return { store, runtime, ride, shown, sessions, sessionOf, review, reviews, streamChecks };
  }

  it("retires only the in-window rides intervals.icu no longer lists, both window ends included, once, and restores one when listed again", async () => {
    const value = await fresh();
    await value.runtime.importBatchWithReport({
      files: [],
      platform_records: [
        await value.ride("i70", "1998-04-24"),
        await value.ride("i71", "1998-04-25"),
        await value.ride("i81", "1998-07-13"),
        await value.ride("i82", "1998-07-14"),
        await value.ride("i84", "1998-07-18"),
      ],
    });
    expect(await value.shown()).toEqual(["i70", "i71", "i81", "i82", "i84"]);

    expect(
      await value.runtime.reconcileUpstreamWindow({
        ...WINDOW,
        presentExternalIds: ["i81"],
        retiredAtMs: RETIRED_AT_MS,
      }),
    ).toEqual({ retired: ["i71", "i82", "i84"], restored: [], rebuilt: true });
    expect(await value.shown(), "the rides left after the window was reconciled").toEqual([
      "i70",
      "i81",
    ]);
    expect(await value.sessions()).toBe(2);
    expect(
      await value.store.all(
        "SELECT external_id, workout_key, session_key FROM source_record WHERE external_id IN ('i71','i82','i84') ORDER BY external_id",
      ),
    ).toEqual([
      { external_id: "i71", workout_key: null, session_key: null },
      { external_id: "i82", workout_key: null, session_key: null },
      { external_id: "i84", workout_key: null, session_key: null },
    ]);

    const settled = await dumpStore(value.store);
    expect(
      await value.runtime.reconcileUpstreamWindow({
        ...WINDOW,
        presentExternalIds: ["i81"],
        retiredAtMs: RETIRED_AT_MS + 1,
      }),
    ).toEqual({ retired: [], restored: [], rebuilt: false });
    expect(await dumpStore(value.store), "the store after the same window again").toBe(settled);

    await value.runtime.importBatchWithReport({
      files: [],
      platform_records: [await value.ride("i82", "1998-07-14")],
    });
    expect(await value.shown(), "a retired ride imported again outside a window").toEqual([
      "i70",
      "i81",
    ]);

    expect(
      await value.runtime.reconcileUpstreamWindow({
        ...WINDOW,
        presentExternalIds: ["i81", "i82"],
        retiredAtMs: RETIRED_AT_MS + 2,
      }),
    ).toEqual({ retired: [], restored: ["i82"], rebuilt: true });
    expect(await value.shown()).toEqual(["i70", "i81", "i82"]);
  });

  it("adds a new ride on the incremental path after a retirement and keeps the retired one out", async () => {
    const value = await fresh();
    await value.runtime.importBatchWithReport({
      files: [],
      platform_records: [
        await value.ride("i81", "1998-07-13"),
        await value.ride("i82", "1998-07-14"),
      ],
    });
    await value.runtime.reconcileUpstreamWindow({
      ...WINDOW,
      presentExternalIds: ["i81"],
      retiredAtMs: RETIRED_AT_MS,
    });
    const phases: string[] = [];
    await value.runtime.importBatchWithReport(
      { files: [], platform_records: [await value.ride("i85", "1998-07-16")] },
      {
        measurePhase: (phase, work) => {
          phases.push(phase);
          return work();
        },
      },
    );
    expect(phases, "the phases the import of one new ride ran").not.toContain("archive-decode");
    expect(await value.shown()).toEqual(["i81", "i85"]);
    expect(
      await value.store.get(
        "SELECT workout_key, session_key FROM source_record WHERE external_id='i82'",
      ),
    ).toEqual({ workout_key: null, session_key: null });
    expect(await value.sessions()).toBe(2);
  });

  it("drops the verdict, note, file read and stream check of a retired ride and keeps the others", async () => {
    const value = await fresh();
    await value.runtime.importBatchWithReport({
      files: [],
      platform_records: [
        await value.ride("i81", "1998-07-13"),
        await value.ride("i82", "1998-07-14"),
      ],
    });
    const sessionOf = async (id: string) =>
      String(
        (
          await value.store.get(
            "SELECT session_key FROM source_record WHERE source='intervals-icu' AND external_id=?",
            [id],
          )
        )?.session_key,
      );
    const kept = await sessionOf("i81");
    const retired = await sessionOf("i82");
    for (const activityId of [kept, retired]) {
      await value.store.run(
        "INSERT INTO activity_review (activity_id, verdict_state, replies, note, note_saved_at_ms, updated_at_ms) VALUES (?, 'not-written', 0, 'Synthetic note', 1, 1)",
        [activityId],
      );
      await value.store.run(
        "INSERT INTO ride_stream_check (activity_id, waited_at_ms, answered_at_ms) VALUES (?, 1, NULL)",
        [activityId],
      );
    }
    const stateRows = async (activityId: string) =>
      Number(
        (
          await value.store.get(
            "SELECT (SELECT COUNT(*) FROM activity_review WHERE activity_id=?) + (SELECT COUNT(*) FROM ride_stream_check WHERE activity_id=?) AS n",
            [activityId, activityId],
          )
        )?.n,
      );

    await value.runtime.reconcileUpstreamWindow({
      ...WINDOW,
      presentExternalIds: ["i81"],
      retiredAtMs: RETIRED_AT_MS,
    });

    expect(await stateRows(retired), "the retired ride's review rows").toBe(0);
    expect(await stateRows(kept), "the kept ride's review rows").toBe(2);
  });

  it("keeps the verdict and note of a ride whose duplicate was deleted, under the ride's new key", async () => {
    const value = await fresh();
    await value.runtime.importBatchWithReport({
      files: [],
      platform_records: [
        await value.ride("i82", "1998-07-14"),
        await value.ride("i83", "1998-07-14"),
      ],
    });
    const merged = await value.sessionOf("i82");
    expect(merged, "the two uploads of one ride").not.toBeNull();
    expect(await value.sessionOf("i83")).toBe(merged);
    const cluster = await value.store.get(
      `SELECT sr.external_id FROM source_record sr
JOIN ingest_candidate_index c ON c.artifact_kind='source_record' AND c.artifact_id=sr.id
JOIN workout w ON w.dedup_cluster_id=c.member_id
WHERE sr.source='intervals-icu'`,
    );
    const keyed = String(cluster?.external_id);
    const kept = keyed === "i82" ? "i83" : "i82";
    await value.review(String(merged), "Synthetic note on the kept upload");

    await value.runtime.reconcileUpstreamWindow({
      ...WINDOW,
      presentExternalIds: [kept],
      retiredAtMs: RETIRED_AT_MS,
    });

    const moved = await value.sessionOf(kept);
    expect(moved, "the kept upload's session").not.toBeNull();
    expect(moved, "the kept upload moved to a new key").not.toBe(merged);
    expect(await value.reviews()).toEqual([
      { activity_id: String(moved), note: "Synthetic note on the kept upload" },
    ]);
    expect(await value.streamChecks(), "the stream check of the old key").toBe(0);
  });

  it("refuses an invalid window and leaves the store alone", async () => {
    const value = await fresh();
    await value.runtime.importBatchWithReport({
      files: [],
      platform_records: [await value.ride("i81", "1998-07-13")],
    });
    const before = await dumpStore(value.store);
    await expect(
      value.runtime.reconcileUpstreamWindow({
        ...WINDOW,
        oldest: "1998-07-19",
        presentExternalIds: [],
        retiredAtMs: RETIRED_AT_MS,
      }),
    ).rejects.toThrow("upstream activity window is invalid");
    expect(await dumpStore(value.store)).toBe(before);
  });
});

describe("a ride's review rows when a rebuild moves rides between session keys", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  const key = (n: number) => `${"a".repeat(63)}${n}`;

  async function storeWithNotes(notes: Readonly<Record<number, string>>) {
    const root = mkdtempSync(join(tmpdir(), "ride-state-settle-"));
    roots.push(root);
    const store: SqlStore & MigratorStore = openSqliteStorage(join(root, "store.db"));
    await runMigrations(store, MIGRATIONS);
    for (const [n, note] of Object.entries(notes)) {
      await store.run(
        "INSERT INTO activity_review (activity_id, verdict_state, replies, note, note_saved_at_ms, updated_at_ms) VALUES (?, 'not-written', 0, ?, 1, 1)",
        [key(Number(n)), note],
      );
      await store.run(
        "INSERT INTO ride_stream_check (activity_id, waited_at_ms, answered_at_ms) VALUES (?, 1, NULL)",
        [key(Number(n))],
      );
    }
    return {
      async settle(
        before: Readonly<Record<number, readonly string[]>>,
        after: Readonly<Record<string, number>>,
      ) {
        await settleRideStateInTransaction(
          store,
          new Map(Object.entries(before).map(([n, ids]) => [key(Number(n)), ids])),
          new Map(Object.entries(after).map(([id, n]) => [id, { session: key(n) }])),
        );
      },
      async notes(): Promise<Record<string, string>> {
        const rows = await store.all("SELECT activity_id, note FROM activity_review");
        return Object.fromEntries(
          rows.map((row) => {
            const id = String(row.activity_id);
            return [id.startsWith("a".repeat(63)) ? id.slice(63) : "away", String(row.note)];
          }),
        );
      },
      async streamChecks(): Promise<string[]> {
        const rows = await store.all("SELECT activity_id FROM ride_stream_check");
        return rows.map((row) => String(row.activity_id).slice(63)).sort();
      },
    };
  }

  it("moves every leg of a brick one key down when its first leg leaves, and back up when it returns", async () => {
    const value = await storeWithNotes({ 0: "A", 1: "B", 2: "C", 3: "D" });
    await value.settle({ 0: ["a"], 1: ["b"], 2: ["c"], 3: ["d"] }, { b: 0, c: 1, d: 2 });
    expect(await value.notes(), "each leg's note after the first leg left").toEqual({
      0: "B",
      1: "C",
      2: "D",
    });
    expect(await value.streamChecks(), "reads the moved legs take again").toEqual([]);

    await value.settle({ 0: ["b"], 1: ["c"], 2: ["d"] }, { a: 0, b: 1, c: 2, d: 3 });
    expect(await value.notes(), "each leg's note after the first leg returned").toEqual({
      1: "B",
      2: "C",
      3: "D",
    });
  });

  it("swaps the notes of two rides that swap keys", async () => {
    const value = await storeWithNotes({ 0: "A", 1: "B" });
    await value.settle({ 0: ["a"], 1: ["b"] }, { a: 1, b: 0 });
    expect(await value.notes()).toEqual({ 0: "B", 1: "A" });
  });

  it("never lands a note on a key two rides move to or a ride keeps, and never leaves it on another ride's key", async () => {
    const merged = await storeWithNotes({ 0: "A", 1: "B" });
    await merged.settle({ 0: ["a"], 1: ["b"] }, { a: 2, b: 2 });
    expect(await merged.notes(), "two rides that became one").toEqual({ 0: "A", 1: "B" });
    expect(await merged.streamChecks()).toEqual(["0", "1"]);

    const split = await storeWithNotes({ 0: "A and B" });
    await split.settle({ 0: ["a", "b"] }, { a: 0, b: 3 });
    expect(await split.notes(), "a ride split in two, one part on its key").toEqual({
      0: "A and B",
    });

    const kept = await storeWithNotes({ 0: "A", 1: "B", 5: "an older ride" });
    await kept.settle({ 0: ["a"], 1: ["b"] }, { a: 5, b: 0 });
    expect(await kept.notes(), "a key a ride that does not move still holds").toEqual({
      0: "B",
      5: "an older ride",
      away: "A",
    });
  });
});
