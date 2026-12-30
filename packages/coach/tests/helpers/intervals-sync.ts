import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { vi } from "vitest";
import type { RuntimeConfigSnapshot } from "@enduragent/coach-contract";
import type { Config, ReferenceRuntime } from "@enduragent/core";
import {
  createCanonicalActivityReader,
  createTrainingCoverageReader,
  createTrainingHistoryReader,
  runMigrations,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createMemoryPlanCalendar } from "../../../../apps/desktop/tests/helpers/plan-calendar-fake.js";
import { runIntervalsBackfillInWriter } from "../../src/backfill.js";
import { runReferenceCapture, type RunReferenceCaptureDependencies } from "../../src/capture.js";
import { createCoachOperations } from "../../src/operations.js";
import { createPlanCalendarOperations } from "../../src/plan-calendar-operations.js";
import { createRecentRidesSource } from "../../src/recent-rides.js";
import type { RideFilePort } from "../../src/ride-file-icu.js";
import type { CoachStoreWriterContext } from "../../src/runtime.js";
import { createStoreRuntime } from "../../src/store-runtime.js";
import { createTrainingHistorySource } from "../../src/training-history.js";
import { fitFile } from "./fit-file.js";
import { NO_PLAN_CHANGES } from "./no-plan-changes.js";

export const ATHLETE_ID = "synthetic-athlete";
export const API_KEY = "synthetic-api-key-sync";
export const SYNC_NOW = Date.parse("1998-07-18T12:00:00.000Z");
const NO_DROPS = { total: 0, visible: 0, restrictions: [], other: 0 };
let captures = 0;

export type Row = Record<string, unknown>;

export type ActivitiesAnswer = "listed" | "fails" | "row-without-id";

export type ActivityAnswer = "observed" | "fails" | "generic-not-found";

export interface FakeIntervals {
  readonly fetch: typeof globalThis.fetch;
  readonly bulkRequests: string[][];
  readonly activityRequests: string[];
  readonly fitFiles: Map<string, Uint8Array<ArrayBuffer>>;
  readonly rideFile?: RideFilePort;
  rides: Row[];
  activities: ActivitiesAnswer;
  activity: ActivityAnswer;
  wellnessFails: boolean;
}

export interface SyncClock {
  now: number;
}

export function rideWithFile(id: string, date: string, name = "Synthetic endurance ride"): Row {
  return {
    id,
    name,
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

export function civilDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function dateKeyOf(date: string): number {
  return Number(date.replaceAll("-", ""));
}

function startS(row: Row): number {
  return Date.parse(String(row.start_date)) / 1_000;
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function activityAnswer(state: FakeIntervals, id: string): Response {
  if (state.activity === "fails") return json({ status: 500, error: "Server Error" }, 500);
  if (state.activity === "generic-not-found") return json({ status: 404, error: "Not Found" }, 404);
  const ride = state.rides.find((row) => row.id === id);
  if (ride !== undefined) return json(ride);
  return new Response(JSON.stringify({ status: 404, error: `Activity ${id} not found` }), {
    status: 404,
    headers: { "content-type": "application/json;charset=utf-8" },
  });
}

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

export function fakeIntervals(
  rides: readonly Row[],
  leaveOut: readonly string[] = [],
): FakeIntervals {
  const bulkRequests: string[][] = [];
  const activityRequests: string[] = [];
  const fitFiles = new Map<string, Uint8Array<ArrayBuffer>>();
  const state: FakeIntervals = {
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname.endsWith("/download-fit-files")) {
        if ((init?.method ?? "GET") !== "POST") return new Response("", { status: 405 });
        const ids = url.searchParams.getAll("ids");
        bulkRequests.push(ids);
        const entries = state.rides
          .filter(
            (ride) =>
              ids.includes(String(ride.id)) &&
              ride.file_type !== null &&
              !leaveOut.includes(String(ride.id)),
          )
          .map((ride): readonly [string, Uint8Array] => [
            `${String(ride.id)}_synthetic.fit`,
            fitFiles.get(String(ride.id)) ??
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
        return json({ status: 404, error: "Not Found" }, 404);
      }
      if (url.pathname === `/api/v1/athlete/${ATHLETE_ID}`) {
        return json({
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
        });
      }
      if (url.pathname.endsWith("/activities")) {
        if (state.activities === "fails") return json({ status: 500, error: "Server Error" }, 500);
        const oldest = url.searchParams.get("oldest") ?? "";
        const newest = url.searchParams.get("newest") ?? "";
        const listed = state.rides.filter((ride) => {
          const date = String(ride.start_date_local).slice(0, 10);
          return date >= oldest && date <= newest;
        });
        if (state.activities === "row-without-id") {
          const { id: _id, ...withoutId } = rideWithFile("unlisted", oldest);
          return json([...listed, withoutId]);
        }
        return json(listed);
      }
      if (url.pathname.endsWith("/wellness")) {
        return state.wellnessFails ? json({ status: 500, error: "Server Error" }, 500) : json([]);
      }
      const single = /^\/api\/v1\/activity\/([^/]+)$/u.exec(url.pathname);
      if (single?.[1] !== undefined) {
        const id = decodeURIComponent(single[1]);
        activityRequests.push(id);
        return activityAnswer(state, id);
      }
      return new Response("", { status: 404 });
    },
    bulkRequests,
    activityRequests,
    fitFiles,
    rides: [...rides],
    activities: "listed",
    activity: "observed",
    wellnessFails: false,
  };
  return state;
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

export function syncHome(roots: string[], prefix: string): AthleteHome {
  const root = mkdtempSync(join(realpathSync(tmpdir()), prefix));
  roots.push(root);
  const home: AthleteHome = {
    root,
    storeDir: join(root, "store"),
    archiveDir: join(root, "archive"),
    configDir: join(root, "config"),
  };
  mkdirSync(home.storeDir, { recursive: true });
  return home;
}

export type SyncOutcome =
  | {
      readonly resolved: true;
      readonly backfill: string | undefined;
      readonly referenceSucceeded: boolean;
    }
  | { readonly resolved: false; readonly error: string };

export async function openSyncingCoach(
  home: AthleteHome,
  intervals: FakeIntervals,
  clock: SyncClock = { now: SYNC_NOW },
  captureDependencies: Pick<RunReferenceCaptureDependencies, "writeSidecars"> = {},
  wrapRuntime?: (
    runtime: ReturnType<typeof createStoreRuntime>,
    store: CoachStoreWriterContext["store"],
  ) => Promise<void>,
) {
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
        lastSyncAt: new Date(clock.now).toISOString(),
        refreshed: [],
        droppedActivities: { overall: NO_DROPS, recent7Days: NO_DROPS },
      }),
    } as unknown as ReferenceRuntime,
    dependencies: {
      capture: (options) =>
        runReferenceCapture(options, {
          wallClock: () => new Date(clock.now),
          uuid: () => `12345678-1234-4123-8123-${String(++captures).padStart(12, "0")}`,
          monotonicNow: () => (monotonic += 250),
          sleep: async () => {},
          ...captureDependencies,
        }),
      fetch: intervals.fetch,
      now: () => new Date(clock.now),
      monotonicNow: () => (monotonic += 250),
    },
  });
  await wrapRuntime?.(runtime, store);
  const operations = createCoachOperations(
    {
      home,
      context,
      runtime,
      intervalsCredentials: { read: async () => ({ apiKey: API_KEY, athleteId: ATHLETE_ID }) },
      historyNewestDate: () => civilDate(clock.now),
      calendarTimeZone: () => "UTC",
      applyRuntimeConfig: async () => {},
      readRuntimeConfig: runtimeSnapshot,
    },
    {
      backfill: (options) =>
        runIntervalsBackfillInWriter({
          ...options,
          clock: { now: () => clock.now, monotonicNow: () => (monotonic += 250) },
          sleep: async () => {},
        }),
    },
  );
  let sequence = 0;
  const calendar = createPlanCalendarOperations({
    store,
    calendar: {
      mirror: createMemoryPlanCalendar().mirror,
      ...(intervals.rideFile === undefined ? {} : { rideFile: intervals.rideFile }),
    },
    identity: {
      deviceId: async () => "intervals-sync-test-device",
      newUlid: () => String(++sequence).padStart(26, "0"),
      hlcStamp: () => ({ physicalMs: clock.now, counter: ++sequence }),
    },
    changes: NO_PLAN_CHANGES,
    todayDateKey: () => dateKeyOf(civilDate(clock.now)),
    now: () => clock.now,
    calendarConnected: () => false,
    dateKeyOfMs: (ms: number) => dateKeyOf(civilDate(ms)),
    changed: async () => {},
    drainIdle: async () => undefined,
    coachText: { available: () => true, writeCoachText: async () => "unused" },
  })["plan.calendar"];
  const trainingHistory = createTrainingHistorySource({
    facts: createTrainingHistoryReader(store),
    coverage: createTrainingCoverageReader(store),
  });
  const recentRides = createRecentRidesSource(createCanonicalActivityReader(store));
  return {
    store,
    calendar,
    async sync(): Promise<SyncOutcome> {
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
    async sessionOf(externalId: string): Promise<string | null> {
      const row = await store.get(
        "SELECT session_key FROM source_record WHERE source='intervals-icu' AND external_id=?",
        [externalId],
      );
      return typeof row?.session_key === "string" ? row.session_key : null;
    },
    async fitFiles(): Promise<number> {
      const row = await store.get("SELECT COUNT(*) AS files FROM raw_file WHERE ext='fit'");
      return Number(row?.files);
    },
    async rides(startDate: string, endDate: string) {
      const answer = await calendar({
        action: "rides",
        startDateKey: dateKeyOf(startDate),
        endDateKey: dateKeyOf(endDate),
      });
      if (answer.status !== "rides") throw new TypeError(`rides answered ${answer.status}`);
      return answer.rides;
    },
    async coachRides() {
      const asOfEpochSeconds = Math.floor(clock.now / 1_000);
      const asOf = new Date(clock.now).toISOString();
      const history = await trainingHistory.readTrainingHistory({
        asOf,
        asOfEpochSeconds,
        calendarTimeZone: "UTC",
        freshness: "fresh",
        sourceRestricted: false,
      });
      if (history.kind !== "computed") throw new TypeError(`training history is ${history.kind}`);
      const recent = await recentRides.readRecentRides({ asOf, asOfEpochSeconds });
      return {
        history: [...(history.previousWeek?.rides.items ?? []), ...history.anchorWeek.rides.items],
        weeks: {
          previous: (history.previousWeek?.rides.items ?? []).map((ride) => ride.id),
          current: history.anchorWeek.rides.items.map((ride) => ride.id),
        },
        recent: recent.kind === "computed" ? recent.items : [],
      };
    },
    async close() {
      await runtime.close();
      await store.close();
    },
  };
}

export type SyncingCoach = Awaited<ReturnType<typeof openSyncingCoach>>;
