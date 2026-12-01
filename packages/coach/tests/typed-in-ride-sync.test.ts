import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RuntimeConfigSnapshot } from "@enduragent/coach-contract";
import type { Config, ReferenceRuntime } from "@enduragent/core";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createMemoryPlanCalendar } from "../../../apps/desktop/tests/helpers/plan-calendar-fake.js";
import { typedInActivity } from "../../sync-intervals-icu/tests/fixtures/typed-in-activity.js";
import { runIntervalsBackfillInWriter } from "../src/backfill.js";
import { readBackfillState } from "../src/backfill-state.js";
import { runReferenceCapture } from "../src/capture.js";
import { createCoachOperations } from "../src/operations.js";
import { createPlanCalendarOperations } from "../src/plan-calendar-operations.js";
import { readRideData } from "../src/plan-calendar-ride-data.js";
import type { CoachStoreWriterContext } from "../src/runtime.js";
import { createStoreRuntime } from "../src/store-runtime.js";
import { fitFile } from "./helpers/fit-file.js";
import { NO_PLAN_CHANGES } from "./helpers/no-plan-changes.js";

const ATHLETE_ID = "synthetic-athlete";
const API_KEY = "synthetic-api-key-typed-in";
const NOW = Date.parse("1998-07-18T12:00:00.000Z");
const NO_DROPS = { total: 0, visible: 0, restrictions: [], other: 0 };
const DIRECT_REQUEST = "the sync called intervals.icu without the store runtime's fetch";

type Row = Record<string, unknown>;

const profile = {
  sportSettings: [
    {
      id: 7,
      athlete_id: ATHLETE_ID,
      types: ["Ride"],
      updated: "1998-07-01T00:00:00.000Z",
      ftp: 250,
      lthr: 165,
      power_zones: [0, 125, 200, 250],
    },
  ],
};

function rideWithFile(id: string, date: string): Row {
  return {
    id,
    name: "Synthetic endurance ride",
    type: "Ride",
    start_date: `${date}T06:00:00Z`,
    start_date_local: `${date}T08:00:00`,
    moving_time: 3_600,
    elapsed_time: 3_700,
    distance: 30_000,
    source: "UPLOAD",
    file_type: "fit",
    file_sport_index: 0,
  };
}

function startS(row: Row): number {
  return Date.parse(String(row.start_date)) / 1_000;
}

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

/** A ZIP with stored (uncompressed) entries, as small as intervals.icu's bulk download needs. */
function storedZip(entries: ReadonlyArray<readonly [string, Uint8Array]>): Uint8Array<ArrayBuffer> {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, bytes] of entries) {
    const filename = Buffer.from(name, "utf8");
    const crc = crc32(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(bytes.byteLength, 18);
    local.writeUInt32LE(bytes.byteLength, 22);
    local.writeUInt16LE(filename.byteLength, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(bytes.byteLength, 20);
    central.writeUInt32LE(bytes.byteLength, 24);
    central.writeUInt16LE(filename.byteLength, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, filename, Buffer.from(bytes));
    centrals.push(central, filename);
    offset += local.byteLength + filename.byteLength + bytes.byteLength;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.byteLength, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

function runtimeSnapshot(): RuntimeConfigSnapshot {
  return {
    schemaVersion: 3,
    llm: { provider: "anthropic", model: "synthetic-model", credential_configured: true },
    intervals: {
      athlete_id: ATHLETE_ID,
      credential_configured: true,
      managedByEnvironment: { athleteId: false },
    },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
      managedByEnvironment: {
        historyTokenBudgetRatio: false,
        idleMinutes: false,
        dailyResetHour: false,
        resetArchiveRetentionDays: false,
        timezone: false,
      },
    },
  };
}

/**
 * A fake intervals.icu that answers like the real one: its bulk FIT download returns a ZIP with
 * one FIT file per requested ride that has a file, and leaves out a ride typed in by hand (or any
 * id in `leaveOut`) without saying so.
 */
function fakeIntervals(rides: readonly Row[], leaveOut: readonly string[] = []) {
  const bulkRequests: string[][] = [];
  const hasFile = (id: string) =>
    rides.some((ride) => ride.id === id && ride.file_type !== null) && !leaveOut.includes(id);
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith("/download-fit-files")) {
      expect(init?.method ?? "GET").toBe("POST");
      const ids = url.searchParams.getAll("ids");
      bulkRequests.push(ids);
      const entries = rides
        .filter((ride) => ids.includes(String(ride.id)) && hasFile(String(ride.id)))
        .map((ride): readonly [string, Uint8Array] => [
          `${String(ride.id)}_synthetic.fit`,
          fitFile({
            laps: [{ startS: startS(ride), elapsedS: Number(ride.elapsed_time) }],
            recordOffsetsS: [0, 60, 120],
          }),
        ]);
      return new Response(storedZip(entries), {
        status: 200,
        headers: { "content-type": "application/zip" },
      });
    }
    if (url.pathname.endsWith("/fit-file") || url.pathname.endsWith("/streams.json")) {
      return new Response(JSON.stringify({ status: 404, error: "Not Found" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.pathname === `/api/v1/athlete/${ATHLETE_ID}`) return json(profile);
    if (url.pathname.endsWith("/activities")) {
      const oldest = url.searchParams.get("oldest") ?? "";
      const newest = url.searchParams.get("newest") ?? "";
      return json(
        rides.filter((ride) => {
          const date = String(ride.start_date_local).slice(0, 10);
          return date >= oldest && date <= newest;
        }),
      );
    }
    if (url.pathname.endsWith("/wellness")) return json([]);
    return new Response("", { status: 404 });
  };
  return { fetch, bulkRequests };
}

describe("a ride typed in by hand in the sync window", () => {
  const roots: string[] = [];
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error(DIRECT_REQUEST);
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  async function syncingCoach(intervals: ReturnType<typeof fakeIntervals>) {
    const root = mkdtempSync(join(realpathSync(tmpdir()), "typed-in-sync-"));
    roots.push(root);
    const home: AthleteHome = {
      root,
      storeDir: join(root, "store"),
      archiveDir: join(root, "archive"),
      configDir: join(root, "config"),
    };
    mkdirSync(home.storeDir, { recursive: true });
    const store = openSqliteStorage(join(home.storeDir, "store.db"));
    await runMigrations(store, MIGRATIONS);
    const context: CoachStoreWriterContext = {
      home,
      store,
      listener: {} as CoachStoreWriterContext["listener"],
    };
    const config: Config = {
      dataSource: "store",
      llm: { provider: "openai-codex", model: "gpt-5.4", apiKey: "" },
      intervals: { apiKey: API_KEY, athleteId: ATHLETE_ID },
      telegram: { botToken: "" },
      session: {
        historyTokenBudgetRatio: 0.3,
        idleMinutes: 0,
        dailyResetHour: 4,
        resetArchiveRetentionDays: 0,
        timezone: "UTC",
      },
      contextWindowTokens: 1000,
      dataDir: "unused",
    };
    let monotonic = 0;
    let captures = 0;
    const runtime = createStoreRuntime({
      env: {},
      config,
      home,
      writerContext: context,
      reference: {
        scheduler: { stop: vi.fn() },
        services: {},
        runScheduledOnce: async () => ({
          kind: "ran",
          lastSyncAt: "1998-07-18T12:00:00.000Z",
          refreshed: [],
          droppedActivities: { overall: NO_DROPS, recent7Days: NO_DROPS },
        }),
      } as unknown as ReferenceRuntime,
      dependencies: {
        capture: (options) =>
          runReferenceCapture(options, {
            wallClock: () => new Date(NOW),
            uuid: () => `12345678-1234-4123-8123-${String(++captures).padStart(12, "0")}`,
            monotonicNow: () => (monotonic += 250),
            sleep: async () => {},
          }),
        fetch: intervals.fetch,
        now: () => new Date(NOW),
        monotonicNow: () => (monotonic += 250),
      },
    });
    const operations = createCoachOperations(
      {
        home,
        context,
        runtime,
        intervalsCredentials: { read: async () => ({ apiKey: API_KEY, athleteId: ATHLETE_ID }) },
        historyNewestDate: () => "1998-07-18",
        calendarTimeZone: () => "UTC",
        applyRuntimeConfig: async () => {},
        readRuntimeConfig: runtimeSnapshot,
      },
      {
        backfill: (options) =>
          runIntervalsBackfillInWriter({
            ...options,
            clock: { now: () => NOW, monotonicNow: () => (monotonic += 250) },
            sleep: async () => {},
          }),
      },
    );
    let sequence = 0;
    const calendar = createPlanCalendarOperations({
      store,
      calendar: createMemoryPlanCalendar(),
      identity: {
        deviceId: async () => "typed-in-test-device",
        newUlid: () => String(++sequence).padStart(26, "0"),
        hlcStamp: () => ({ physicalMs: NOW, counter: ++sequence }),
      },
      changes: NO_PLAN_CHANGES,
      todayDateKey: () => 19980718,
      now: () => NOW,
      calendarConnected: () => false,
      dateKeyOfMs: () => 19980718,
      changed: async () => {},
      coachText: { available: () => true, writeCoachText: async () => "unused" },
    });
    return {
      store,
      async sync() {
        return operations.sync({}).then(
          (value) => ({
            resolved: true as const,
            backfill: value.backfill,
            referenceSucceeded: value.referenceSucceeded,
          }),
          (error: unknown) => ({
            resolved: false as const,
            error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
          }),
        );
      },
      calendar: calendar["plan.calendar"],
      async sessionOf(externalId: string): Promise<string> {
        const row = await store.get(
          "SELECT session_key FROM source_record WHERE source='intervals-icu' AND external_id=?",
          [externalId],
        );
        if (typeof row?.session_key !== "string") throw new TypeError(`no session for ${externalId}`);
        return row.session_key;
      },
      async fitFiles(): Promise<number> {
        const row = await store.get("SELECT COUNT(*) AS files FROM raw_file WHERE ext='fit'");
        return Number(row?.files);
      },
      async close() {
        await runtime.close();
        await store.close();
      },
    };
  }

  it("never puts the typed-in ride in a bulk FIT request; the sync completes and Activity review lists it as summary only", async () => {
    const typedIn = typedInActivity("i83", "1998-07-15");
    const intervals = fakeIntervals([
      rideWithFile("i81", "1998-07-13"),
      rideWithFile("i82", "1998-07-14"),
      typedIn,
      rideWithFile("i84", "1998-07-16"),
      rideWithFile("i85", "1998-07-17"),
    ]);
    const coach = await syncingCoach(intervals);
    try {
      expect(await coach.sync(), "what the sync answered").toEqual({
        resolved: true,
        backfill: "completed",
        referenceSucceeded: true,
      });
      expect(intervals.bulkRequests.flat().sort()).toEqual(["i81", "i82", "i84", "i85"]);
      expect(await readBackfillState(coach.store)).toEqual({ kind: "complete" });
      expect(await coach.fitFiles()).toBe(4);

      const session = await coach.sessionOf("i83");
      const rides = await coach.calendar({
        action: "rides",
        startDateKey: 19980713,
        endDateKey: 19980718,
      });
      expect(rides.status).toBe("rides");
      if (rides.status !== "rides") return;
      expect(rides.rides.find((ride) => ride.activityId === session)).toMatchObject({
        fromIntervals: true,
        intervalsActivityId: "i83",
        durationS: 1_800,
        distanceM: 9_000,
      });
      expect((await readRideData(coach.store, session, "i83")).file).toBe("typed-in");
      expect(
        await coach.calendar({ action: "read-review", activityId: session }),
      ).toMatchObject({ status: "review", review: { blocked: "none" } });
      await coach.calendar({
        action: "write-verdict",
        activityId: session,
        event: "opens",
        expected: { state: "not-written", replies: 0 },
      });
      await expect
        .poll(async () => coach.calendar({ action: "read-review", activityId: session }))
        .toMatchObject({ review: { verdict: { state: "kept", from: "summary" } } });
    } finally {
      await coach.close();
    }
  });

  it("keeps the other rides when intervals.icu leaves one out of the ZIP, and does not ask for it again", async () => {
    const intervals = fakeIntervals(
      ["i81", "i82", "i83", "i84", "i85"].map((id, index) =>
        rideWithFile(id, `1998-07-1${index + 3}`),
      ),
      ["i83"],
    );
    const coach = await syncingCoach(intervals);
    try {
      expect(await coach.sync(), "what the first sync answered").toEqual({
        resolved: true,
        backfill: "completed",
        referenceSucceeded: true,
      });
      expect(await readBackfillState(coach.store)).toEqual({ kind: "complete" });
      expect(await coach.fitFiles()).toBe(4);
      const leftOut = await coach.sessionOf("i83");
      expect((await readRideData(coach.store, leftOut, "i83")).file).toBe("waiting");
      const asked = intervals.bulkRequests.length;

      expect(await coach.sync(), "what the next sync answered").toEqual({
        resolved: true,
        backfill: "completed",
        referenceSucceeded: true,
      });
      expect(intervals.bulkRequests, "the next sync asked for FIT files again").toHaveLength(asked);
    } finally {
      await coach.close();
    }
  });
});
