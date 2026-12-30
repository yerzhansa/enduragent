import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  createPlanRepository,
  createPlanWorkoutMatchRepository,
} from "@enduragent/kernel/planning";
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
        start_date_local: `${date}T${at}:00`,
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
    async function visibleNotes(): Promise<readonly { activity_id: string; note: string }[]> {
      return (
        await store.all(`SELECT r.activity_id, r.note FROM activity_review r
JOIN session s ON s.session_key = r.activity_id
ORDER BY r.note`)
      ).map((row) => ({ activity_id: String(row.activity_id), note: String(row.note) }));
    }
    async function reconcileUpstreamWindowWithout(id: string) {
      const listed = (
        await store.all("SELECT external_id FROM source_record WHERE source='intervals-icu'")
      )
        .map((row) => String(row.external_id))
        .filter((external) => external !== id);
      return runtime.reconcileUpstreamWindow({
        ...WINDOW,
        presentExternalIds: listed,
        deletedExternalIds: [id],
        retiredAtMs: RETIRED_AT_MS,
      });
    }
    return {
      store,
      runtime,
      ride,
      shown,
      sessions,
      sessionOf,
      review,
      reviews,
      streamChecks,
      visibleNotes,
      reconcileUpstreamWindowWithout,
    };
  }

  it("retires only the in-window rides intervals.icu answered deleted, both window ends included, once, and restores one when listed again", async () => {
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
        deletedExternalIds: ["i70", "i71", "i81", "i82", "i84"],
        retiredAtMs: RETIRED_AT_MS,
      }),
      "a reconcile naming a ride before the window, and a listed ride, as deleted",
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
        deletedExternalIds: ["i71", "i82", "i84"],
        retiredAtMs: RETIRED_AT_MS + 1,
      }),
    ).toEqual({ retired: [], restored: [], rebuilt: false });
    expect(await dumpStore(value.store), "the store after the same window again").toBe(settled);

    expect(
      await value.runtime.reconcileUpstreamWindow({
        ...WINDOW,
        presentExternalIds: ["i81", "i82"],
        deletedExternalIds: [],
        retiredAtMs: RETIRED_AT_MS + 2,
      }),
    ).toEqual({ retired: [], restored: ["i82"], rebuilt: true });
    expect(await value.shown()).toEqual(["i70", "i81", "i82"]);
  });

  it("brings a retired ride back with its note when intervals.icu answers with it outside a window, as after a date move", async () => {
    const value = await fresh();
    await value.runtime.importBatchWithReport({
      files: [],
      platform_records: [
        await value.ride("i80", "1998-07-12"),
        await value.ride("i81", "1998-07-13"),
        await value.ride("i82", "1998-07-14"),
      ],
    });
    await value.review(String(await value.sessionOf("i82")), "Synthetic note on i82");
    await value.reconcileUpstreamWindowWithout("i82");
    expect(await value.shown(), "the rides once i82 left the list").toEqual(["i80", "i81"]);
    expect(await value.reviews(), "the note while i82 is retired").toEqual([
      { activity_id: expect.not.stringMatching(/^a/u), note: "Synthetic note on i82" },
    ]);
    expect(await value.visibleNotes(), "notes shown on a ride while i82 is retired").toEqual([]);

    await value.runtime.importBatchWithReport({
      files: [],
      platform_records: [await value.ride("i82", "1998-03-01")],
    });

    expect(await value.shown(), "the rides once a backfill page lists i82 again").toEqual([
      "i80",
      "i81",
      "i82",
    ]);
    expect(await value.visibleNotes()).toEqual([
      { activity_id: String(await value.sessionOf("i82")), note: "Synthetic note on i82" },
    ]);
    expect(await value.store.all("SELECT * FROM source_record_retirement")).toEqual([]);
  });

  it.each<readonly [string, readonly string[], readonly string[], readonly string[]]>([
    ["an empty list", [], ["i82", "i85"], ["i82", "i85"]],
    [
      "a list missing 4 of 6 rides",
      ["i80", "i81"],
      ["i82", "i83", "i84", "i85"],
      ["i82", "i83", "i84", "i85"],
    ],
    [
      "a list missing every ride",
      [],
      ["i80", "i81", "i82", "i83", "i84", "i85"],
      ["i80", "i81", "i82", "i83", "i84", "i85"],
    ],
    [
      "a list missing 4 rides, one of them not answered deleted",
      ["i80", "i81"],
      ["i82", "i83", "i84"],
      ["i82", "i83", "i84"],
    ],
  ])(
    "retires from %s only the rides intervals.icu answered deleted",
    async (_case, present, deleted, retired) => {
      const value = await fresh();
      const ids = ["i80", "i81", "i82", "i83", "i84", "i85"];
      await value.runtime.importBatchWithReport({
        files: [],
        platform_records: await Promise.all(
          ids.map((id, day) => value.ride(id, `1998-07-${String(day + 10)}`)),
        ),
      });

      expect(
        await value.runtime.reconcileUpstreamWindow({
          ...WINDOW,
          presentExternalIds: present,
          deletedExternalIds: deleted,
          retiredAtMs: RETIRED_AT_MS,
        }),
      ).toEqual({ retired, restored: [], rebuilt: true });
      expect(await value.shown()).toEqual(ids.filter((id) => !retired.includes(id)));
    },
  );

  it("retires 3 of 4 rides, and then a last ride, each once it is answered deleted", async () => {
    const value = await fresh();
    await value.runtime.importBatchWithReport({
      files: [],
      platform_records: [
        await value.ride("i80", "1998-07-10"),
        await value.ride("i81", "1998-07-11"),
        await value.ride("i82", "1998-07-12"),
        await value.ride("i83", "1998-07-13"),
      ],
    });
    expect(
      (
        await value.runtime.reconcileUpstreamWindow({
          ...WINDOW,
          presentExternalIds: ["i80"],
          deletedExternalIds: ["i81", "i82", "i83"],
          retiredAtMs: RETIRED_AT_MS,
        })
      ).retired,
    ).toEqual(["i81", "i82", "i83"]);
    expect(
      await value.runtime.reconcileUpstreamWindow({
        ...WINDOW,
        presentExternalIds: ["i99"],
        deletedExternalIds: ["i80"],
        retiredAtMs: RETIRED_AT_MS + 1,
      }),
    ).toEqual({ retired: ["i80"], restored: [], rebuilt: true });
    expect(await value.shown()).toEqual([]);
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
      deletedExternalIds: ["i82"],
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

  it("hides the verdict and note of a retired ride, drops its stream check, and keeps the others", async () => {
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
      deletedExternalIds: ["i82"],
      retiredAtMs: RETIRED_AT_MS,
    });

    expect(await stateRows(retired), "the retired ride's review rows").toBe(0);
    expect(await stateRows(kept), "the kept ride's review rows").toBe(2);
    expect(
      (await value.store.all("SELECT origin_key FROM parked_ride_review")).map((row) =>
        String(row.origin_key),
      ),
      "the retired ride's parked review",
    ).toEqual([retired]);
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
      deletedExternalIds: [keyed],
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

  it("carries a ride's verdict and note to its new key when a plain import adds a duplicate that keys it", async () => {
    const value = await fresh();
    await value.runtime.importBatchWithReport({
      files: [],
      platform_records: [await value.ride("i82", "1998-07-14")],
    });
    const first = String(await value.sessionOf("i82"));
    await value.review(first, "Synthetic note on the first upload");
    const phases: string[] = [];

    await value.runtime.importBatchWithReport(
      { files: [], platform_records: [await value.ride("i88", "1998-07-14")] },
      {
        measurePhase: (phase, work) => {
          phases.push(phase);
          return work();
        },
      },
    );

    const merged = await value.sessionOf("i82");
    expect(phases[0], "the first phase: topology on the incremental path").toBe("topology");
    expect(await value.sessionOf("i88"), "the two uploads as one ride").toBe(merged);
    expect(merged, "the ride's key once the duplicate keys it").not.toBe(first);
    expect(await value.visibleNotes()).toEqual([
      { activity_id: String(merged), note: "Synthetic note on the first upload" },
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
        deletedExternalIds: ["i81"],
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
  const PLAN = `${"0".repeat(25)}1`;
  const workoutId = (n: number) => `${"0".repeat(24)}${String(n + 10)}`;

  async function storeWithNotes(
    notes: Readonly<Record<number, string>>,
    matched: readonly number[] = [],
  ) {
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
    const plan = {
      id: PLAN,
      originId: null,
      name: "Synthetic block",
      primaryGoal: "Finish",
      startDateKey: 19980713,
      targetDateKey: null,
      status: "active",
      kind: "short_race_preparation",
      totalWeeks: 4,
      weekStartDay: 1,
      structureJson: "{}",
      createdAtMs: 1,
      updatedAtMs: 1,
      deviceId: "settle-test",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    } as const;
    const workout = (n: number) =>
      ({
        id: workoutId(n),
        planId: PLAN,
        dateKey: 19980713 + n,
        sport: "cycling",
        name: `Synthetic workout ${String(n)}`,
        durationS: 3_600,
        structureJson: "{}",
        origin: "coach",
        deviceId: "settle-test",
        hlcPhysicalMs: 1,
        hlcCounter: 0,
      }) as const;
    await createPlanRepository(store).replace(plan, [0, 1, 2, 3, 4, 5].map(workout));
    const matches = createPlanWorkoutMatchRepository(store);
    const observe = (n: number, activity: string) =>
      matches.observe({
        id: `${"0".repeat(23)}${String(n + 100)}`,
        planId: PLAN,
        planWorkoutId: workoutId(n),
        activityId: activity,
        providerActivityId: null,
        providerEventId: null,
        source: "heuristic",
        decision: "confirmed",
        activityDateKey: 19980713 + n,
        activitySport: "cycling",
        activityDurationS: 3_600,
        observedAtMs: 10,
        decidedAtMs: 11,
        deviceId: "settle-test",
        hlcPhysicalMs: 10,
        hlcCounter: 0,
      });
    for (const n of matched) await observe(n, key(n));
    const short = (id: string) => (id.startsWith("a".repeat(63)) ? id.slice(63) : "parked");
    return {
      store,
      observe,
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
        const rows = await store.all(
          "SELECT activity_id, note FROM activity_review WHERE activity_id GLOB 'aaa*'",
        );
        return Object.fromEntries(
          rows.map((row) => [short(String(row.activity_id)), String(row.note)]),
        );
      },
      async parked(): Promise<string[]> {
        const rows = await store.all(`SELECT r.note FROM activity_review r
JOIN parked_ride_review p ON p.parking_key = r.activity_id
ORDER BY r.note`);
        return rows.map((row) => String(row.note));
      },
      async matches(): Promise<Record<string, string>> {
        const rows = await store.all(
          "SELECT plan_workout_id, activity_id, decision FROM plan_workout_match",
        );
        return Object.fromEntries(
          rows.map((row) => [
            String(Number(String(row.plan_workout_id)) - 10),
            `${short(String(row.activity_id))} ${String(row.decision)}`,
          ]),
        );
      },
      async streamChecks(): Promise<string[]> {
        const rows = await store.all("SELECT activity_id FROM ride_stream_check");
        return rows.map((row) => short(String(row.activity_id))).sort();
      },
    };
  }

  it("moves every leg of a brick one key down when its first leg leaves, and back up when it returns", async () => {
    const value = await storeWithNotes({ 0: "A", 1: "B", 2: "C", 3: "D" }, [0, 1, 2, 3]);
    await value.settle({ 0: ["a"], 1: ["b"], 2: ["c"], 3: ["d"] }, { b: 0, c: 1, d: 2 });
    expect(await value.notes(), "each leg's note after the first leg left").toEqual({
      0: "B",
      1: "C",
      2: "D",
    });
    expect(await value.parked(), "the first leg's note while it is away").toEqual(["A"]);
    expect(await value.matches(), "each leg's planned workout after the first leg left").toEqual({
      1: "0 confirmed",
      2: "1 confirmed",
      3: "2 confirmed",
    });
    expect(await value.streamChecks(), "reads the moved legs take again").toEqual([]);

    await value.settle({ 0: ["b"], 1: ["c"], 2: ["d"] }, { a: 0, b: 1, c: 2, d: 3 });
    expect(await value.notes(), "each leg's note after the first leg returned").toEqual({
      0: "A",
      1: "B",
      2: "C",
      3: "D",
    });
    expect(await value.parked()).toEqual([]);
    expect(await value.matches()).toEqual({
      1: "1 confirmed",
      2: "2 confirmed",
      3: "3 confirmed",
    });
  });

  it("swaps the notes of two rides that swap keys", async () => {
    const value = await storeWithNotes({ 0: "A", 1: "B" }, [0, 1]);
    await value.settle({ 0: ["a"], 1: ["b"] }, { a: 1, b: 0 });
    expect(await value.notes()).toEqual({ 0: "B", 1: "A" });
    expect(await value.matches()).toEqual({ 0: "1 confirmed", 1: "0 confirmed" });
  });

  it("parks the notes of two rides that became one, frees their planned workouts, and brings each note back when they part", async () => {
    const value = await storeWithNotes({ 0: "A", 1: "B" }, [0, 1]);
    await value.settle({ 0: ["a"], 1: ["b"] }, { a: 2, b: 2 });
    expect(await value.notes(), "the notes shown on a ride").toEqual({});
    expect(await value.parked()).toEqual(["A", "B"]);
    expect(await value.streamChecks()).toEqual([]);
    expect(await value.matches(), "the planned workouts matched to a ride").toEqual({});
    await value.observe(0, key(2));
    expect(await value.matches(), "the freed workout matched to the merged ride").toEqual({
      0: "2 confirmed",
    });

    await value.settle({ 2: ["a", "b"] }, { a: 4, b: 5 });
    expect(await value.notes(), "each part's note once the rides parted").toEqual({
      4: "A",
      5: "B",
    });
    expect(await value.parked()).toEqual([]);
  });

  it("keeps a split ride's note on the part that keeps its key, and parks it when neither part does", async () => {
    const kept = await storeWithNotes({ 0: "A and B" });
    await kept.settle({ 0: ["a", "b"] }, { a: 0, b: 3 });
    expect(await kept.notes(), "a ride split in two, one part on its key").toEqual({
      0: "A and B",
    });

    const moved = await storeWithNotes({ 0: "A and B" });
    await moved.settle({ 0: ["a", "b"] }, { a: 2, b: 3 });
    expect(await moved.notes(), "a ride split in two, neither part on its key").toEqual({});
    expect(await moved.parked()).toEqual(["A and B"]);
  });

  it("lands a moving ride's current note on a key that holds an orphan note, and parks the orphan", async () => {
    const value = await storeWithNotes({ 0: "A", 1: "B", 5: "an older ride" }, [0, 1]);
    await value.settle({ 0: ["a"], 1: ["b"] }, { a: 5, b: 0 });
    expect(await value.notes(), "the notes shown on each ride").toEqual({ 0: "B", 5: "A" });
    expect(await value.parked(), "the orphan note").toEqual(["an older ride"]);
    expect(await value.matches()).toEqual({ 0: "5 confirmed", 1: "0 confirmed" });
    expect(await value.streamChecks(), "the orphan's read and the moved rides' reads").toEqual([]);
  });

  it("never lands a note on a key a ride keeps", async () => {
    const value = await storeWithNotes({ 0: "A", 1: "B" }, [0, 1]);
    await value.settle({ 0: ["a"], 1: ["b"] }, { a: 1, b: 1 });
    expect(await value.notes()).toEqual({ 1: "B" });
    expect(await value.parked()).toEqual(["A"]);
    expect(await value.matches()).toEqual({ 1: "1 confirmed" });
  });

  it("lands a ride's current note and plan match on a key a kept-aside note also wants, and keeps that note aside until the key is free", async () => {
    const value = await storeWithNotes({ 0: "kept-aside note", 1: "current note" }, [1]);
    await value.settle({ 0: ["b"], 1: ["c"] }, { c: 1 });
    expect(await value.parked(), "the note of the ride that left").toEqual(["kept-aside note"]);

    await value.settle({ 1: ["c"] }, { b: 2, c: 2 });
    expect(await value.notes(), "the notes shown once both rides share a key").toEqual({
      2: "current note",
    });
    expect(await value.matches(), "the planned workout of the shown ride").toEqual({
      1: "2 confirmed",
    });
    expect(await value.parked()).toEqual(["kept-aside note"]);

    await value.settle({ 2: ["b", "c"] }, { b: 2, c: 2 });
    expect(await value.notes(), "the notes after another rebuild").toEqual({ 2: "current note" });
    expect(await value.parked()).toEqual(["kept-aside note"]);

    await value.settle({ 2: ["b", "c"] }, { b: 3, c: 2 });
    expect(await value.notes(), "the notes once the rides part").toEqual({
      2: "current note",
      3: "kept-aside note",
    });
    expect(await value.parked()).toEqual([]);
    expect(await value.matches()).toEqual({ 1: "2 confirmed" });
  });

  it.each([
    ["the latest, kept aside first", "first note", "first note", "second note"],
    ["the latest, kept aside second", "second note", "second note", "first note"],
    ["on a tie, the first kept aside", null, "first note", "second note"],
  ] as const)(
    "lands %s, of two kept-aside notes that want the same free key",
    async (_case, latest, shown, aside) => {
      const value = await storeWithNotes({ 0: "first note", 1: "second note" });
      await value.settle({ 0: ["a"], 1: ["b"] }, {});
      await value.store.run("UPDATE activity_review SET updated_at_ms = 5 WHERE note = ?", [
        latest ?? "",
      ]);

      await value.settle({}, { a: 3, b: 3 });

      expect(await value.notes(), "the note shown on the ride").toEqual({ 3: shown });
      expect(await value.parked()).toEqual([aside]);
    },
  );

  it("keeps a kept-aside note off a key two rides were just kept aside from, and lands the latest of the three once the key is free", async () => {
    const value = await storeWithNotes({ 0: "old note", 1: "A", 2: "B" });
    await value.settle({ 0: ["x"], 1: ["a"], 2: ["b"] }, { a: 1, b: 2 });
    expect(await value.parked(), "the note of the ride that left").toEqual(["old note"]);
    await value.store.run("UPDATE activity_review SET updated_at_ms = 7 WHERE note = 'A'");
    await value.store.run("UPDATE activity_review SET updated_at_ms = 5 WHERE note = 'B'");

    await value.settle({ 1: ["a"], 2: ["b"] }, { a: 5, b: 5, x: 5 });
    expect(await value.notes(), "the notes once the three rides share a key").toEqual({});
    expect(await value.parked()).toEqual(["A", "B", "old note"]);

    await value.settle({}, { a: 5, b: 5, x: 5 });
    expect(await value.notes(), "the notes after the next rebuild").toEqual({ 5: "A" });
    expect(await value.parked()).toEqual(["B", "old note"]);
  });

  describe("when a leftover row holds the key of a ride that comes back", () => {
    const READ_TABLES = [
      [
        "a laps download",
        "INSERT INTO ride_file_read (activity_id, outcome, read_at_ms) VALUES (?, 'no-file', 2)",
      ],
      [
        "an intervals download",
        "INSERT INTO ride_interval_read (activity_id, intervals_json, read_at_ms) VALUES (?, '[]', 2)",
      ],
      [
        "a check for file data",
        "INSERT INTO ride_stream_check (activity_id, waited_at_ms, answered_at_ms) VALUES (?, 2, NULL)",
      ],
    ] as const;

    async function leftWith(note: string) {
      const value = await storeWithNotes({ 0: note });
      await value.settle({ 0: ["a"] }, {});
      expect(await value.parked(), "the note while the ride is away").toEqual([note]);
      return value;
    }

    it.each(READ_TABLES)("lands the kept-aside note over the row of %s", async (_name, insert) => {
      const value = await leftWith("Synthetic note");
      await value.store.run(insert, [key(0)]);

      await value.settle({}, { a: 0 });

      expect(await value.notes(), "the note on the ride").toEqual({ 0: "Synthetic note" });
      expect(await value.parked()).toEqual([]);
    });

    it.each(READ_TABLES)(
      "lands a note that an older version left aside behind the row of %s",
      async (_name, insert) => {
        const value = await leftWith("Synthetic note");
        await value.store.run(insert, [key(0)]);

        await value.settle({ 0: ["a"] }, { a: 0 });

        expect(await value.notes(), "the note on the ride").toEqual({ 0: "Synthetic note" });
        expect(await value.parked()).toEqual([]);
      },
    );

    it.each(READ_TABLES)(
      "clears the row of %s when the note lands, so that the ride is read again",
      async (_name, insert) => {
        const value = await leftWith("Synthetic note");
        await value.store.run(insert, [key(0)]);

        await value.settle({}, { a: 0 });

        const left = await value.store.all(`SELECT activity_id FROM ride_file_read
UNION ALL SELECT activity_id FROM ride_interval_read
UNION ALL SELECT activity_id FROM ride_stream_check`);
        expect(left).toEqual([]);
      },
    );

    const TEXTLESS_REVIEWS = [
      [
        "nothing, after the athlete cleared a note",
        "INSERT INTO activity_review (activity_id, verdict_state, replies, updated_at_ms) VALUES (?, 'not-written', 0, 9)",
      ],
      [
        "only a failed attempt",
        `INSERT INTO activity_review (activity_id, verdict_state, verdict_for, verdict_trigger, verdict_used_plan,
  verdict_used_note, verdict_started_at_ms, verdict_failed_by, replies, updated_at_ms)
VALUES (?, 'failed', 'no-workout', 'opened', 0, 0, 8, 'model', 1, 9)`,
      ],
      [
        "only a first verdict that is still being written",
        `INSERT INTO activity_review (activity_id, verdict_state, verdict_for, verdict_trigger, verdict_used_plan,
  verdict_used_note, verdict_started_at_ms, replies, updated_at_ms)
VALUES (?, 'writing', 'no-workout', 'opened', 0, 0, 8, 1, 9)`,
      ],
    ] as const;

    it.each(TEXTLESS_REVIEWS)(
      "lands the kept-aside note over a review that holds %s",
      async (_name, insert) => {
        const value = await leftWith("Synthetic note");
        await value.store.run(insert, [key(0)]);

        await value.settle({ 0: ["a"] }, { a: 0 });

        expect(await value.notes(), "the note on the ride").toEqual({ 0: "Synthetic note" });
        expect(await value.parked()).toEqual([]);
      },
    );

    it.each(TEXTLESS_REVIEWS)(
      "lands the note, not the newer kept-aside review that holds %s",
      async (_name, insert) => {
        const value = await leftWith("Synthetic note");
        await value.store.run(insert, [key(0)]);
        await value.settle({ 0: ["a"] }, {});

        await value.settle({}, { a: 0 });

        expect(await value.notes(), "the note on the ride").toEqual({ 0: "Synthetic note" });
      },
    );

    it("lands the note on the new key of a ride that moves there with no verdict and no note", async () => {
      const value = await leftWith("Synthetic note");
      await value.store.run(TEXTLESS_REVIEWS[0][1], [key(1)]);

      await value.settle({ 1: ["b"] }, { a: 2, b: 2 });

      expect(await value.notes(), "the note on the ride").toEqual({ 2: "Synthetic note" });
      expect(await value.parked()).toEqual([]);
    });

    it("never lands an older note over a newer one, and keeps the older one aside", async () => {
      const value = await leftWith("older note");
      await value.store.run(
        "INSERT INTO activity_review (activity_id, verdict_state, replies, note, note_saved_at_ms, updated_at_ms) VALUES (?, 'not-written', 0, 'newer note', 9, 9)",
        [key(0)],
      );

      await value.settle({ 0: ["a"] }, { a: 0 });

      expect(await value.notes(), "the note on the ride").toEqual({ 0: "newer note" });
      expect(await value.parked(), "the older note").toEqual(["older note"]);
    });

    it("never lands an older note over a failed attempt that still holds an earlier verdict", async () => {
      const value = await leftWith("older note");
      await value.store.run(
        `INSERT INTO activity_review (activity_id, verdict_state, verdict_for, verdict_trigger, verdict_used_plan,
  verdict_used_note, verdict_started_at_ms, verdict_failed_by, replies, earlier_text, earlier_written_at_ms,
  earlier_for, earlier_trigger, earlier_used_plan, earlier_used_note, earlier_replies, updated_at_ms)
VALUES (?, 'failed', 'no-workout', 'asked', 0, 0, 8, 'model', 2, 'newer verdict', 7, 'no-workout', 'opened', 0, 0, 1, 9)`,
        [key(0)],
      );

      await value.settle({ 0: ["a"] }, { a: 0 });

      const shown = await value.store.get(
        "SELECT earlier_text, note FROM activity_review WHERE activity_id = ?",
        [key(0)],
      );
      expect(shown).toEqual({ earlier_text: "newer verdict", note: null });
      expect(await value.parked(), "the older note").toEqual(["older note"]);
    });

    it("never lands an older note over a newer verdict, and keeps the older one aside", async () => {
      const value = await leftWith("older note");
      await value.store.run(
        `INSERT INTO activity_review (activity_id, verdict_state, verdict_for, verdict_trigger, verdict_used_plan,
  verdict_used_note, verdict_text, verdict_started_at_ms, verdict_written_at_ms, replies, updated_at_ms)
VALUES (?, 'kept', 'no-workout', 'opened', 0, 0, 'newer verdict', 8, 9, 1, 9)`,
        [key(0)],
      );

      await value.settle({ 0: ["a"] }, { a: 0 });

      const shown = await value.store.get(
        "SELECT verdict_text, note FROM activity_review WHERE activity_id = ?",
        [key(0)],
      );
      expect(shown).toEqual({ verdict_text: "newer verdict", note: null });
      expect(await value.parked(), "the older note").toEqual(["older note"]);
    });
  });
});
