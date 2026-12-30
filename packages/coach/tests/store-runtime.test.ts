import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  recordIntervalsCredentialResponse,
  type Config,
  type ReferenceRuntime,
} from "@enduragent/core";
import type { ReferenceCaptureManifest } from "@enduragent/kernel/reference/capture";
import type { ProducedLocalBundle } from "@enduragent/kernel/reference/local-bundle";
import { runMigrations, type SqlReadStore } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import type { CaptureReport, LaneReport, RowDrop } from "@enduragent/sync-intervals-icu";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferenceCaptureRunError, ReplacedCaptureNotReplayableError } from "../src/capture.js";
import { seedSession } from "./helpers/training-seed.js";
import {
  createStoreRuntime,
  STORE_REFRESH_INTERVAL_MS,
  type StoreRuntime,
  type WindowCapture,
} from "../src/store-runtime.js";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const config: Config = {
  dataSource: "store",
  llm: { provider: "openai-codex", model: "gpt-5.4", apiKey: "" },
  intervals: { apiKey: "synthetic", athleteId: "synthetic-athlete" },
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
const manifest = {
  capture_id: "12345678-1234-4123-8123-123456789abc",
  plan: {
    capture_epoch_ms: Date.parse("1998-07-18T12:00:00.000Z"),
    frozenNow: "1998-07-18T12:00:00.000Z",
    calendar_timezone: "UTC",
  },
} as ReferenceCaptureManifest;
const produced: ProducedLocalBundle = {
  captureId: manifest.capture_id,
  captureClock: {
    captureEpochMs: manifest.plan.capture_epoch_ms,
    civilDateTime: manifest.plan.frozenNow,
    calendarTimeZone: "UTC",
  },
  bundle: { activities: [], wellness: [], ftpHistory: [], athlete: { sportSettings: [] } },
};

async function skipCurveRefresh(
  options: Parameters<typeof import("../src/analytics-curves.js").runAnalyticsCurveRefresh>[0],
) {
  return {
    kind: "skipped" as const,
    generationId: "a".repeat(64),
    frozenAt: options.frozenAt.toISOString(),
    physicalRequests: 0,
    decodedBytes: 0,
    failure: "request-budget-exhausted" as const,
  };
}

function emptyReadonlyStore(): SqlReadStore {
  return {
    get: vi.fn(async () => undefined),
    all: vi.fn(async () => []),
    close: vi.fn(async () => {}),
  };
}

async function makeRuntime(
  runtimeConfig: Config = config,
  readConfig?: () => Config,
  readonlyStore: SqlReadStore = emptyReadonlyStore(),
  platform?: NodeJS.Platform,
) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "store-runtime-"));
  roots.push(root);
  let runtime!: StoreRuntime;
  const reference = {
    scheduler: { stop: vi.fn() },
    services: {},
    runScheduledOnce: vi.fn(async () => {
      runtime.attemptLedgerForRun().charge("legacy", "legacy:reference");
      return {
        kind: "ran",
        lastSyncAt: "1998-07-18T12:00:00.000Z",
        refreshed: [],
        droppedActivities: {
          overall: { total: 0, visible: 0, restrictions: [], other: 0 },
          recent7Days: { total: 0, visible: 0, restrictions: [], other: 0 },
        },
      } as const;
    }),
  } as unknown as ReferenceRuntime;
  const capture = vi.fn(
    async (options: Parameters<typeof import("../src/capture.js").runReferenceCapture>[0]) => {
      options.attemptLedger!.charge("store", "store:settings");
      return { manifest };
    },
  );
  const refreshCurves = vi.fn(
    async (
      options: Parameters<typeof import("../src/analytics-curves.js").runAnalyticsCurveRefresh>[0],
    ) => {
      const reservation = options.attemptLedger.tryReserve("store", "store:analytics-curves", 4);
      if (reservation === null) throw new Error("synthetic curve reservation failed");
      for (let index = 0; index < 4; index += 1) reservation.charge();
      reservation.release();
      return {
        kind: "promoted" as const,
        generationId: "a".repeat(64),
        frozenAt: options.frozenAt.toISOString(),
        physicalRequests: 4 as const,
        decodedBytes: 0,
      };
    },
  );
  const produce = vi.fn(async () => produced);
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response("{}"));
  const openReadonlyStore = vi.fn(() => readonlyStore);
  runtime = createStoreRuntime({
    env: {},
    config: runtimeConfig,
    readConfig,
    home: {
      root,
      storeDir: join(root, "store"),
      archiveDir: join(root, "archive"),
      configDir: join(root, "config"),
    },
    reference,
    ...(platform === undefined ? {} : { platform }),
    dependencies: {
      capture,
      refreshCurves,
      produce,
      fetch,
      now: () => new Date("1998-07-18T12:00:00.000Z"),
      monotonicNow: () => 1,
      openReadonlyStore,
      schedulerDependencies: { nowEpochMs: () => Date.now() },
    },
  });
  return {
    root,
    runtime,
    capture,
    refreshCurves,
    produce,
    fetch,
    reference,
    readonlyStore,
    openReadonlyStore,
  };
}

async function expectPublished(runtime: StoreRuntime): Promise<void> {
  const athlete = await runtime.athleteData.getAthlete();
  if (!athlete.ok) throw new Error(athlete.message);
  const { sportSettings } = athlete.value as { readonly sportSettings: unknown };
  expect(sportSettings).toBe(produced.bundle.athlete?.sportSettings);
}

async function expectNothingPublished(runtime: StoreRuntime): Promise<void> {
  await expect(runtime.athleteData.getAthlete()).resolves.toMatchObject({
    ok: false,
    error: "store_read_unavailable",
  });
}

describe("StoreRuntime read-only store", () => {
  it("opens the read-only store on the first activity read, not at creation", async () => {
    const { runtime, openReadonlyStore } = await makeRuntime();

    expect(openReadonlyStore).not.toHaveBeenCalled();
    await runtime.athleteData.listActivities({ start: "1998-07-01", end: "1998-07-18" });

    expect(openReadonlyStore).toHaveBeenCalledTimes(1);
  });

  it("does not open the read-only store for a read after close", async () => {
    const { runtime, openReadonlyStore } = await makeRuntime();
    await runtime.close();

    await expect(
      runtime.athleteData.listActivities({ start: "1998-07-01", end: "1998-07-18" }),
    ).resolves.toMatchObject({ ok: false, error: "store_read_unavailable" });
    expect(openReadonlyStore).not.toHaveBeenCalled();
  });

  it("lists each stored ride's recorded load by activity id", async () => {
    const store = openSqliteStorage(":memory:");
    await runMigrations(store, MIGRATIONS);
    await seedSession(store, "a".repeat(64), 19_980_716, 55.4);
    await seedSession(store, "b".repeat(64), 19_980_717, null);
    await seedSession(store, "c".repeat(64), 19_980_717, null, "running");
    const { runtime } = await makeRuntime(config, undefined, store);

    const listed = await runtime.athleteData.listActivities({
      start: "1998-07-01",
      end: "1998-07-18",
    });
    const loads = await runtime.athleteData.listActivityLoads?.({
      start: "1998-07-01",
      end: "1998-07-18",
    });

    expect(listed.ok && listed.value.map((row) => (row as { id: string }).id).sort()).toEqual([
      "a".repeat(64),
      "b".repeat(64),
      "c".repeat(64),
    ]);
    expect(loads).toEqual(new Map([["a".repeat(64), 55.4]]));
  });
});

describe("StoreRuntime capture health", () => {
  const CLEAN: LaneReport = { fetched: 1, landed: 1, drops: [], unfetched: [] };
  const rejectedDay = (payloadIndex: number): RowDrop => ({
    lane: "wellness",
    payloadIndex,
    externalId: `1998-07-1${payloadIndex}`,
    localDate: `1998-07-1${payloadIndex}`,
    phase: "landing",
    reason: "landing",
    field: "restingHR",
    errorName: null,
  });
  const reportWith = (wellness: LaneReport): CaptureReport => ({
    settings: CLEAN,
    activities: CLEAN,
    wellness,
    streams: CLEAN,
  });

  async function windowFor(
    report: CaptureReport | undefined,
    bundle: ProducedLocalBundle = produced,
  ) {
    const made = await makeRuntime();
    made.produce.mockResolvedValue(bundle);
    made.capture.mockImplementation(async (options) => {
      options.attemptLedger!.charge("store", "store:settings");
      return report === undefined ? { manifest } : { manifest, report };
    });
    const window = await made.runtime.runWindow();
    const logs = async (): Promise<Record<string, unknown>[]> => {
      const raw = await readFile(join(made.root, "logs", "log.jsonl"), "utf8").catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return "";
          throw error;
        },
      );
      return raw
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    };
    return { ...made, window, logs };
  }

  it("logs a lost wellness lane with its counts, still publishes, and tells the coach the sync failed", async () => {
    const { runtime, window, logs } = await windowFor(
      reportWith({
        fetched: 3,
        landed: 0,
        drops: [rejectedDay(5), rejectedDay(6), rejectedDay(7)],
        unfetched: [],
      }),
    );

    expect(window.published).toBe(true);
    await expectPublished(runtime);
    expect(await logs()).toEqual([
      expect.objectContaining({
        level: "error",
        component: "sync",
        event: "capture_lane_lost",
        lane: "wellness",
        fetched: 3,
        landed: 0,
        drops: [
          "wellness[5] landing: landing of restingHR",
          "wellness[6] landing: landing of restingHR",
          "wellness[7] landing: landing of restingHR",
        ],
      }),
    ]);
    await expect(runtime.athleteData.listWellness({ start: "1998-07-01" })).resolves.toEqual({
      ok: false,
      error: "wellness_unreadable",
      message: "Wellness data failed to sync. This is a sync fault, not missing athlete data.",
    });
  });

  it("warns about a lane that kept some rows, logs at most five drops, and tells the coach which days of a read are missing", async () => {
    const kept: ProducedLocalBundle["bundle"]["wellness"] = ["1998-07-17", "1998-07-18"].map(
      (id) => ({ id, weight: 70, restingHR: 50, hrv: 60, sleepSecs: 28_800, sleepQuality: 3 }),
    );
    const { runtime, window, logs } = await windowFor(
      reportWith({
        fetched: 9,
        landed: 2,
        drops: [0, 1, 2, 3, 4, 5, 6].map(rejectedDay),
        unfetched: [],
      }),
      { ...produced, bundle: { ...produced.bundle, wellness: kept } },
    );

    expect(window.published).toBe(true);
    const records = await logs();
    expect(records).toEqual([
      expect.objectContaining({
        level: "warn",
        event: "capture_lane_partial",
        lane: "wellness",
        fetched: 9,
        landed: 2,
      }),
    ]);
    expect(records[0]?.drops).toHaveLength(5);
    await expect(
      runtime.athleteData.listWellness({ start: "1998-07-15", end: "1998-07-18" }),
    ).resolves.toMatchObject({
      ok: true,
      value: kept,
      notice: "Wellness is incomplete: 2 of 4 days failed to sync and are missing here.",
    });
    const complete = await runtime.athleteData.listWellness({
      start: "1998-07-17",
      end: "1998-07-18",
    });
    expect(complete).toMatchObject({ ok: true, value: kept });
    expect(complete).not.toHaveProperty("notice");
  });

  it("logs the rows that lost a lane, not the rows the provider withheld before them", async () => {
    const withheld = (payloadIndex: number): RowDrop => ({
      lane: "activities",
      payloadIndex,
      externalId: null,
      localDate: null,
      phase: "decode",
      reason: "source-restricted",
      field: null,
      errorName: null,
    });
    const broken: RowDrop = {
      lane: "activities",
      payloadIndex: 6,
      externalId: null,
      localDate: null,
      phase: "decode",
      reason: "unclassified",
      field: null,
      errorName: "TypeError",
    };
    const { logs } = await windowFor({
      ...reportWith(CLEAN),
      activities: {
        fetched: 7,
        landed: 0,
        drops: [...[0, 1, 2, 3, 4, 5].map(withheld), broken],
        unfetched: [],
      },
    });

    expect(await logs()).toEqual([
      expect.objectContaining({
        event: "capture_lane_lost",
        lane: "activities",
        fetched: 7,
        landed: 0,
        drops: ["activities[6] decode: unclassified (TypeError)"],
      }),
    ]);
  });

  it("keeps the published capture and its standing when the next capture cannot be turned into a bundle", async () => {
    const { runtime, capture, produce } = await windowFor(reportWith(CLEAN));
    capture.mockImplementation(async (options) => {
      options.attemptLedger!.charge("store", "store:settings");
      return {
        manifest,
        report: reportWith({
          fetched: 3,
          landed: 0,
          drops: [5, 6, 7].map(rejectedDay),
          unfetched: [],
        }),
      };
    });
    produce.mockRejectedValueOnce(new Error("synthetic produce failure"));

    await expect(runtime.runWindow()).rejects.toThrow("synthetic produce failure");

    await expectPublished(runtime);
    await expect(runtime.athleteData.listWellness({ start: "1998-07-01" })).resolves.toMatchObject({
      ok: true,
      value: [],
    });
  });

  it("logs a refused replacement under its own event with the capture it could not replace", async () => {
    const { runtime, capture, logs } = await windowFor(reportWith(CLEAN));
    capture.mockRejectedValueOnce(
      new ReferenceCaptureRunError("capture", {
        cause: new ReplacedCaptureNotReplayableError(manifest.capture_id, {
          cause: new Error("private detail"),
        }),
      }),
    );

    await expect(runtime.runWindow()).rejects.toBeInstanceOf(ReferenceCaptureRunError);

    const records = await logs();
    expect(records).toEqual([
      expect.objectContaining({
        level: "error",
        component: "sync",
        event: "capture_replacement_refused",
        replacesCaptureId: manifest.capture_id,
      }),
    ]);
    expect(JSON.stringify(records)).not.toContain("private detail");
    await expectPublished(runtime);
  });

  it("logs nothing and reads wellness as before when every lane is ok", async () => {
    const { runtime, logs } = await windowFor(reportWith(CLEAN));

    expect(await logs()).toEqual([]);
    const read = await runtime.athleteData.listWellness({ start: "1998-07-01" });
    expect(read).toMatchObject({ ok: true, value: [] });
    expect(read).not.toHaveProperty("notice");
  });

  it("reads an empty wellness list as no data when a capture comes without a report", async () => {
    const { runtime, window, logs } = await windowFor(undefined);

    expect(window.published).toBe(true);
    expect(await logs()).toEqual([]);
    await expect(runtime.athleteData.listWellness({ start: "1998-07-01" })).resolves.toMatchObject({
      ok: true,
      value: [],
    });
  });
});

describe("StoreRuntime", () => {
  it("threads the resolved calendar timezone into Reference capture", async () => {
    const { runtime, capture } = await makeRuntime({
      ...config,
      session: { ...config.session, timezone: "Asia/Almaty" },
    });

    await runtime.runWindow();

    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({
        calendarTimeZone: "Asia/Almaty",
        reviewedOn: "1998-07-18",
      }),
    );
    await runtime.close();
  });

  it("threads injected win32 semantics into Reference capture", async () => {
    const { runtime, capture } = await makeRuntime(
      config,
      undefined,
      emptyReadonlyStore(),
      "win32",
    );

    await runtime.runWindow();

    expect(capture).toHaveBeenCalledWith(expect.objectContaining({ platform: "win32" }));
    await runtime.close();
  });

  it("runs base capture, curve acquisition, and legacy refresh in one ledger window", async () => {
    const { runtime, capture, refreshCurves, produce, reference } = await makeRuntime();
    const result = await runtime.runWindow();
    expect(result.counts).toMatchObject({
      storeRequests: 5,
      legacyRequests: 1,
      totalRequests: 6,
      byTag: { "store:settings": 1, "store:analytics-curves": 4 },
    });
    expect(refreshCurves).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: "synthetic",
        athleteId: "synthetic-athlete",
        frozenAt: new Date("1998-07-18T12:00:00.000Z"),
        frozenOn: "1998-07-18",
      }),
    );
    expect(capture.mock.invocationCallOrder[0]).toBeLessThan(
      refreshCurves.mock.invocationCallOrder[0]!,
    );
    expect(refreshCurves.mock.invocationCallOrder[0]).toBeLessThan(
      produce.mock.invocationCallOrder[0]!,
    );
    expect(reference.runScheduledOnce).toHaveBeenCalledTimes(1);
    await expectPublished(runtime);
    await runtime.close();
  });

  it("surfaces the current Reference restriction summary without persisting it", async () => {
    const { runtime, reference } = await makeRuntime();
    const droppedActivities = {
      overall: {
        total: 67,
        visible: 5,
        restrictions: [{ reason: "source-restricted" as const, source: "STRAVA", count: 60 }],
        other: 2,
      },
      recent7Days: {
        total: 5,
        visible: 1,
        restrictions: [{ reason: "source-restricted" as const, source: "STRAVA", count: 4 }],
        other: 0,
      },
    };
    vi.mocked(reference.runScheduledOnce).mockImplementationOnce(async () => {
      runtime.attemptLedgerForRun().charge("legacy", "legacy:reference");
      return {
        kind: "ran",
        lastSyncAt: "1998-07-18T12:00:00.000Z",
        refreshed: [],
        droppedActivities,
      };
    });

    const result = await runtime.runWindow();

    expect(result.droppedActivities).toEqual(droppedActivities);
    expect(runtime.currentDroppedActivities()).toEqual(droppedActivities);
    vi.mocked(reference.runScheduledOnce).mockImplementationOnce(async () => {
      runtime.attemptLedgerForRun().charge("legacy", "legacy:reference");
      return { kind: "failed", reason: "fetch_failed", failures: [] };
    });

    const failedRefresh = await runtime.runWindow();

    expect(failedRefresh).toMatchObject({ legacySucceeded: false, droppedActivities });
    expect(runtime.currentDroppedActivities()).toEqual(droppedActivities);
    await runtime.close();
  });

  it("waits for both base lanes before reserving optional curve capacity", async () => {
    const { runtime, refreshCurves, reference } = await makeRuntime();
    let releaseLegacy!: () => void;
    let markLegacyStarted!: () => void;
    const legacyStarted = new Promise<void>((resolve) => {
      markLegacyStarted = resolve;
    });
    vi.mocked(reference.runScheduledOnce).mockImplementationOnce(async () => {
      runtime.attemptLedgerForRun().charge("legacy", "legacy:reference");
      markLegacyStarted();
      await new Promise<void>((resolve) => {
        releaseLegacy = resolve;
      });
      return {
        kind: "ran",
        lastSyncAt: "1998-07-18T12:00:00.000Z",
        refreshed: [],
        droppedActivities: {
          overall: { total: 0, visible: 0, restrictions: [], other: 0 },
          recent7Days: { total: 0, visible: 0, restrictions: [], other: 0 },
        },
      };
    });

    const window = runtime.runWindow();
    await legacyStarted;
    await Promise.resolve();
    expect(refreshCurves).not.toHaveBeenCalled();
    releaseLegacy();
    await expect(window).resolves.toMatchObject({ published: true, legacySucceeded: true });
    expect(refreshCurves).toHaveBeenCalledTimes(1);
    await runtime.close();
  });

  it("skips both provider lanes when the intervals.icu API key is empty", async () => {
    const { runtime, capture, refreshCurves, produce, reference } = await makeRuntime({
      ...config,
      intervals: { ...config.intervals, apiKey: "" },
    });
    const result = await runtime.runWindow();
    expect(result).toMatchObject({
      published: false,
      counts: { storeRequests: 0, legacyRequests: 0, totalRequests: 0 },
      legacySucceeded: true,
    });
    expect(capture).not.toHaveBeenCalled();
    expect(refreshCurves).not.toHaveBeenCalled();
    expect(produce).not.toHaveBeenCalled();
    expect(reference.runScheduledOnce).not.toHaveBeenCalled();
    await expectNothingPublished(runtime);
    await runtime.close();
  });

  it("skips scheduled refreshes while intervals.icu rejects the sign-in and resumes after a new one", async () => {
    vi.useFakeTimers();
    try {
      const rejected = "intervals-oauth:fixture-rejected-before-schedule";
      const replacement = "intervals-oauth:fixture-replacement-sign-in";
      recordIntervalsCredentialResponse(rejected, 401);
      let active: Config = { ...config, intervals: { apiKey: rejected, athleteId: "0" } };
      const { root, runtime, capture, refreshCurves, produce, reference } = await makeRuntime(
        active,
        () => active,
      );
      runtime.startScheduler();

      await vi.advanceTimersByTimeAsync(STORE_REFRESH_INTERVAL_MS);
      await vi.advanceTimersByTimeAsync(STORE_REFRESH_INTERVAL_MS);
      expect(capture).not.toHaveBeenCalled();
      expect(refreshCurves).not.toHaveBeenCalled();
      expect(produce).not.toHaveBeenCalled();
      expect(reference.runScheduledOnce).not.toHaveBeenCalled();
      const lines = (await readFile(join(root, "logs", "log.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(lines).toEqual([
        expect.objectContaining({
          level: "info",
          component: "sync",
          event: "scheduled_store_refresh_skipped",
          reason: "credential-rejected",
        }),
        expect.objectContaining({ event: "scheduled_store_refresh_skipped" }),
      ]);
      expect(lines.map((line) => JSON.stringify(line)).join("\n")).not.toContain(
        "fixture-rejected-before-schedule",
      );

      active = { ...active, intervals: { apiKey: replacement, athleteId: "0" } };
      await vi.advanceTimersByTimeAsync(STORE_REFRESH_INTERVAL_MS);
      expect(capture).toHaveBeenCalledOnce();
      expect(capture).toHaveBeenCalledWith(expect.objectContaining({ apiKey: replacement }));
      expect(reference.runScheduledOnce).toHaveBeenCalledOnce();
      await runtime.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps scheduled refreshes for an API key that intervals.icu refused", async () => {
    vi.useFakeTimers();
    try {
      const apiKey = "fixture-refused-scheduled-api-key";
      recordIntervalsCredentialResponse(apiKey, 401);
      const { runtime, capture, reference } = await makeRuntime({
        ...config,
        intervals: { apiKey, athleteId: "0" },
      });
      runtime.startScheduler();

      await vi.advanceTimersByTimeAsync(STORE_REFRESH_INTERVAL_MS);
      expect(capture).toHaveBeenCalledOnce();
      expect(capture).toHaveBeenCalledWith(expect.objectContaining({ apiKey }));
      expect(reference.runScheduledOnce).toHaveBeenCalledOnce();
      await runtime.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("still refreshes on request while intervals.icu rejects the sign-in", async () => {
    const rejected = "intervals-oauth:fixture-rejected-before-sync-now";
    recordIntervalsCredentialResponse(rejected, 401);
    const { runtime, capture, reference } = await makeRuntime({
      ...config,
      intervals: { apiKey: rejected, athleteId: "0" },
    });

    const result = await runtime.runWindowAfter(async () => {});
    expect(capture).toHaveBeenCalledWith(expect.objectContaining({ apiKey: rejected }));
    expect(reference.runScheduledOnce).toHaveBeenCalledOnce();
    expect(result.counts.totalRequests).toBeGreaterThan(0);
    await runtime.close();
  });

  it("reads an applied intervals overlay at the next store window", async () => {
    let activeConfig: Config = {
      ...config,
      intervals: { apiKey: "", athleteId: "unconfigured" },
    };
    const { runtime, capture } = await makeRuntime(activeConfig, () => activeConfig);
    await runtime.runWindow();
    expect(capture).not.toHaveBeenCalled();
    activeConfig = {
      ...activeConfig,
      intervals: { apiKey: "placeholder", athleteId: "new-athlete" },
    };
    await runtime.runWindow();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: "placeholder", athleteId: "new-athlete" }),
    );
    await runtime.close();
  });

  it("retains the prior complete snapshot after a later capture failure", async () => {
    const { runtime, capture, refreshCurves } = await makeRuntime();
    await runtime.runWindow();
    refreshCurves.mockClear();
    capture.mockRejectedValueOnce(new Error("capture failed"));
    await expect(runtime.runWindow()).rejects.toThrow("capture failed");
    expect(refreshCurves).not.toHaveBeenCalled();
    await expectPublished(runtime);
    await runtime.close();
  });

  it("isolates an unexpected curve refresh failure and publishes the base snapshot", async () => {
    const { root, runtime, refreshCurves, produce } = await makeRuntime();
    refreshCurves.mockRejectedValueOnce(
      Object.assign(new Error("curve adapter failed"), {
        apiKey: "SECRET-CURVE-KEY",
        authorization: "Basic SECRET",
      }),
    );

    await expect(runtime.runWindow()).resolves.toMatchObject({
      published: true,
      legacySucceeded: true,
      counts: { storeRequests: 1, legacyRequests: 1, totalRequests: 2 },
    });
    expect(produce).toHaveBeenCalledTimes(1);
    await expectPublished(runtime);

    const raw = await readFile(join(root, "logs", "log.jsonl"), "utf8");
    expect(JSON.parse(raw.trim())).toMatchObject({
      level: "warn",
      component: "sync",
      event: "analytics_curve_refresh_failed",
      err: { name: "Error", authorization: "[redacted]" },
    });
    expect(raw).not.toContain("curve adapter failed");
    expect(JSON.parse(raw.trim()).err).not.toHaveProperty("message");
    expect(JSON.parse(raw.trim()).err).not.toHaveProperty("stack");
    expect(raw).not.toContain("SECRET-CURVE-KEY");
    expect(raw).not.toContain("Basic SECRET");
    await runtime.close();
  });

  it("logs a redacted scheduled refresh failure, retains the snapshot, and reschedules", async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "store-runtime-scheduled-error-"));
    roots.push(root);
    const scheduled: Array<() => void> = [];
    let schedulerNow = Date.parse("1998-07-18T12:00:00.000Z");
    let markRescheduled!: () => void;
    const rescheduled = new Promise<void>((resolve) => {
      markRescheduled = resolve;
    });
    const handle = { unref: vi.fn() } as unknown as ReturnType<typeof setTimeout>;
    const reference = {
      scheduler: { stop: vi.fn() },
      services: {},
      runScheduledOnce: vi.fn(async () => ({
        kind: "ran",
        lastSyncAt: "",
        refreshed: [],
        droppedActivities: {
          overall: { total: 0, visible: 0, restrictions: [], other: 0 },
          recent7Days: { total: 0, visible: 0, restrictions: [], other: 0 },
        },
      })),
    } as unknown as ReferenceRuntime;
    const capture = vi
      .fn<() => Promise<WindowCapture>>()
      .mockResolvedValueOnce({ manifest })
      .mockRejectedValueOnce(
        Object.assign(new Error("capture failed"), {
          payload: { apiKey: "SECRET-API-KEY" },
          authorization: "Bearer SECRET",
        }),
      );
    const runtime = createStoreRuntime({
      env: {},
      config,
      home: {
        root,
        storeDir: join(root, "store"),
        archiveDir: join(root, "archive"),
        configDir: join(root, "config"),
      },
      reference,
      dependencies: {
        capture,
        refreshCurves: skipCurveRefresh,
        produce: vi.fn(async () => produced),
        now: () => new Date("1998-07-18T12:00:00.000Z"),
        monotonicNow: () => 1,
        openReadonlyStore: () => emptyReadonlyStore(),
        schedulerDependencies: {
          nowEpochMs: () => schedulerNow,
          setTimeout: vi.fn((callback: () => void) => {
            scheduled.push(callback);
            if (scheduled.length === 2) markRescheduled();
            return handle;
          }) as unknown as typeof setTimeout,
          clearTimeout: vi.fn() as unknown as typeof clearTimeout,
        },
      },
    });
    await runtime.runWindow();
    runtime.startScheduler();
    schedulerNow = Date.parse("1998-07-18T18:00:00.000Z");
    scheduled[0]!();
    await rescheduled;

    const raw = await readFile(join(root, "logs", "log.jsonl"), "utf8");
    const lines = raw.trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      level: "error",
      component: "sync",
      event: "scheduled_store_refresh_failed",
      err: {
        name: "Error",
        authorization: "[redacted]",
      },
    });
    expect(raw).not.toContain("capture failed");
    expect(JSON.parse(lines[0]!).err).not.toHaveProperty("message");
    expect(JSON.parse(lines[0]!).err).not.toHaveProperty("stack");
    expect(raw).not.toContain("SECRET-API-KEY");
    expect(raw).not.toContain("Bearer SECRET");
    await expectPublished(runtime);
    expect(scheduled).toHaveLength(2);
    await runtime.close();
  });

  it("owns one unref'd scheduler timer, skips overlap, and closes once", async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "store-runtime-timer-"));
    roots.push(root);
    const unref = vi.fn(),
      clear = vi.fn();
    const handle = { unref } as unknown as ReturnType<typeof setTimeout>;
    let release!: () => void;
    const reference = {
      scheduler: { stop: vi.fn() },
      services: {},
      runScheduledOnce: vi.fn(async () => ({
        kind: "ran",
        lastSyncAt: "",
        refreshed: [],
        droppedActivities: {
          overall: { total: 0, visible: 0, restrictions: [], other: 0 },
          recent7Days: { total: 0, visible: 0, restrictions: [], other: 0 },
        },
      })),
    } as unknown as ReferenceRuntime;
    const runtime = createStoreRuntime({
      env: {},
      config,
      home: {
        root,
        storeDir: join(root, "store"),
        archiveDir: join(root, "archive"),
        configDir: join(root, "config"),
      },
      reference,
      dependencies: {
        capture: vi.fn(
          () =>
            new Promise<WindowCapture>((resolve) => {
              release = () => resolve({ manifest });
            }),
        ),
        refreshCurves: skipCurveRefresh,
        produce: vi.fn(async () => produced),
        now: () => new Date("1998-07-18T12:00:00.000Z"),
        monotonicNow: () => 1,
        openReadonlyStore: () => emptyReadonlyStore(),
        schedulerDependencies: {
          nowEpochMs: () => new Date("1998-07-18T12:00:00.000Z").getTime(),
          setTimeout: (() => handle) as unknown as typeof setTimeout,
          clearTimeout: clear as unknown as typeof clearTimeout,
        },
      },
    });
    runtime.startScheduler();
    runtime.startScheduler();
    expect(unref).toHaveBeenCalledTimes(1);
    const first = runtime.runWindow(),
      second = runtime.runWindow();
    expect(first).toBe(second);
    release();
    await first;
    await runtime.close();
    await runtime.close();
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it("settles an active window before exclusive work and coalesces refreshes behind it", async () => {
    const { runtime, capture, reference } = await makeRuntime();
    let releaseWindow!: () => void;
    let captureCalls = 0;
    capture.mockImplementation(async () => {
      captureCalls += 1;
      if (captureCalls === 1) {
        await new Promise<void>((resolve) => {
          releaseWindow = resolve;
        });
      }
      return { manifest };
    });
    const active = runtime.runWindow();
    while (releaseWindow === undefined) await Promise.resolve();
    let releaseWork!: () => void;
    let markWorkStarted!: () => void;
    const workStarted = new Promise<void>((resolve) => {
      markWorkStarted = resolve;
    });
    const trace: string[] = [];
    const after = runtime.runWindowAfter(async () => {
      trace.push("work");
      markWorkStarted();
      await new Promise<void>((resolve) => {
        releaseWork = resolve;
      });
    });
    await Promise.resolve();
    expect(trace).toEqual([]);
    releaseWindow();
    await active;
    await workStarted;
    const manual = runtime.runWindow();
    expect(manual).toBe(after);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(reference.runScheduledOnce).toHaveBeenCalledTimes(1);
    releaseWork();
    await expect(after).resolves.toMatchObject({ published: true });
    expect(capture).toHaveBeenCalledTimes(2);
    expect(reference.runScheduledOnce).toHaveBeenCalledTimes(2);
    await runtime.close();
  });

  it("admits writes and refresh windows through one FIFO in both orders", async () => {
    const { runtime, capture } = await makeRuntime();
    let releaseWrite!: () => void;
    const trace: string[] = [];
    const write = runtime.runActivityWrite(
      async () => {
        trace.push("write:start");
        await new Promise<void>((resolve) => {
          releaseWrite = resolve;
        });
        trace.push("write:end");
        return "written";
      },
      () => [],
    );
    const windowAfterWrite = runtime.runWindow();
    expect(capture).not.toHaveBeenCalled();
    releaseWrite();
    await expect(write).resolves.toEqual({
      value: "written",
      activityReadAvailable: false,
    });
    await windowAfterWrite;
    expect(capture).toHaveBeenCalledTimes(1);

    let releaseWindow!: () => void;
    capture.mockImplementationOnce(async () => {
      trace.push("window:start");
      await new Promise<void>((resolve) => {
        releaseWindow = resolve;
      });
      trace.push("window:end");
      return { manifest };
    });
    const window = runtime.runWindow();
    const writeAfterWindow = runtime.runActivityWrite(
      async () => {
        trace.push("write:after-window");
        return "second";
      },
      () => [],
    );
    await Promise.resolve();
    expect(trace).not.toContain("write:after-window");
    releaseWindow();
    await window;
    await expect(writeAfterWindow).resolves.toMatchObject({
      value: "second",
      activityReadAvailable: false,
    });
    expect(trace).toEqual([
      "write:start",
      "write:end",
      "window:start",
      "window:end",
      "write:after-window",
    ]);
    await runtime.close();
  });

  it("admits store work while a window's provider request is in flight, never beside its store steps", async () => {
    const { runtime, capture, fetch } = await makeRuntime();
    const trace: string[] = [];
    let answerProvider!: (response: Response) => void;
    fetch.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          answerProvider = resolve;
        }),
    );
    capture.mockImplementationOnce(async (options) => {
      trace.push("window:request");
      await options.baseFetch!("https://intervals.icu/synthetic");
      trace.push("window:store");
      return { manifest };
    });
    const window = runtime.runWindow();
    await expect(
      runtime.runExclusive(async () => {
        trace.push("read");
        return "read";
      }),
    ).resolves.toBe("read");
    expect(trace).toEqual(["window:request", "read"]);

    let finishWrite!: () => void;
    const write = runtime.runExclusive(async () => {
      trace.push("write:start");
      await new Promise<void>((resolve) => {
        finishWrite = resolve;
      });
      trace.push("write:end");
    });
    answerProvider(new Response("{}"));
    await new Promise((resolve) => setImmediate(resolve));
    expect(trace).toEqual(["window:request", "read", "write:start"]);
    finishWrite();
    await write;
    await expect(window).resolves.toMatchObject({ published: true });
    expect(trace).toEqual(["window:request", "read", "write:start", "write:end", "window:store"]);
    await runtime.close();
  });

  it("keeps the store lane free until the whole response body has arrived", async () => {
    const { runtime, capture, fetch } = await makeRuntime();
    const trace: string[] = [];
    let sendBody!: () => void;
    fetch.mockImplementationOnce(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              sendBody = () => {
                controller.enqueue(new TextEncoder().encode('{"rides":3}'));
                controller.close();
              };
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    capture.mockImplementationOnce(async (options) => {
      const response = await options.baseFetch!("https://intervals.icu/synthetic");
      trace.push(`window:${response.status}:${await response.text()}`);
      return { manifest };
    });
    const window = runtime.runWindow();
    while (sendBody === undefined) await new Promise((resolve) => setImmediate(resolve));
    await runtime.runExclusive(async () => {
      trace.push("read:before-body");
    });
    sendBody();
    await window;
    expect(trace).toEqual(["read:before-body", 'window:200:{"rides":3}']);
    await runtime.close();
  });

  it("passes a response without a body through the off-lane fetch", async () => {
    const { runtime, capture, fetch } = await makeRuntime();
    fetch.mockImplementationOnce(async () => new Response(null, { status: 304 }));
    let status: number | undefined;
    capture.mockImplementationOnce(async (options) => {
      status = (await options.baseFetch!("https://intervals.icu/synthetic")).status;
      return { manifest };
    });
    await runtime.runWindow();
    expect(status).toBe(304);
    await runtime.close();
  });

  it("admits store work while pre-window work, the curve refresh and the legacy refresh wait on the provider", async () => {
    const { runtime, reference, refreshCurves, fetch } = await makeRuntime();
    const trace: string[] = [];
    const pending: Array<(response: Response) => void> = [];
    fetch.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          pending.push(resolve);
        }),
    );
    const nextRequest = async (): Promise<(response: Response) => void> => {
      while (pending.length === 0) await new Promise((resolve) => setImmediate(resolve));
      return pending.shift()!;
    };
    let answerLegacy!: (value: Awaited<ReturnType<ReferenceRuntime["runScheduledOnce"]>>) => void;
    vi.mocked(reference.runScheduledOnce).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerLegacy = resolve;
        }),
    );
    refreshCurves.mockImplementationOnce(async (options) => {
      await options.baseFetch!("https://intervals.icu/synthetic-curves");
      trace.push("curves:store");
      return {
        kind: "promoted" as const,
        generationId: "a".repeat(64),
        frozenAt: options.frozenAt.toISOString(),
        physicalRequests: 4 as const,
        decodedBytes: 0,
      };
    });
    const window = runtime.runWindowAfter(async (_signal, fetchOffStoreLane) => {
      await fetchOffStoreLane("https://intervals.icu/synthetic-backfill");
      trace.push("backfill:store");
    });

    const answerBackfill = await nextRequest();
    await runtime.runExclusive(async () => {
      trace.push("read:during-backfill");
    });
    answerBackfill(new Response("{}"));

    while (answerLegacy === undefined) await new Promise((resolve) => setImmediate(resolve));
    await runtime.runExclusive(async () => {
      trace.push("read:during-legacy");
    });
    answerLegacy({
      kind: "ran",
      lastSyncAt: "1998-07-18T12:00:00.000Z",
      refreshed: [],
      droppedActivities: {
        overall: { total: 0, visible: 0, restrictions: [], other: 0 },
        recent7Days: { total: 0, visible: 0, restrictions: [], other: 0 },
      },
    });

    const answerCurves = await nextRequest();
    await runtime.runExclusive(async () => {
      trace.push("read:during-curves");
    });
    answerCurves(new Response("{}"));

    await expect(window).resolves.toMatchObject({ published: true, legacySucceeded: true });
    expect(trace).toEqual([
      "read:during-backfill",
      "backfill:store",
      "read:during-legacy",
      "read:during-curves",
      "curves:store",
    ]);
    await runtime.close();
  });

  it("lets store work run while the work before a window waits off the store lane", async () => {
    const { runtime } = await makeRuntime();
    const trace: string[] = [];
    const window = runtime.runWindowAfter(async (_signal, _fetchOffStoreLane, offStoreLane) => {
      await offStoreLane?.(async () => {
        await runtime.runExclusive(async () => {
          trace.push("read:during-wait");
        });
      });
      trace.push("before-window:store");
    });
    const outside = runtime.runOutsideWindow(async () => {
      trace.push("outside");
    });

    await expect(window).resolves.toMatchObject({ published: true });
    await outside;
    expect(trace).toEqual(["read:during-wait", "before-window:store", "outside"]);
    await runtime.close();
  });

  it("keeps windows, activity writes and outside-window work behind a window whose request is in flight", async () => {
    const { runtime, capture, fetch } = await makeRuntime();
    const trace: string[] = [];
    let answerProvider!: (response: Response) => void;
    fetch.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          answerProvider = resolve;
        }),
    );
    capture.mockImplementationOnce(async (options) => {
      trace.push("window:request");
      await options.baseFetch!("https://intervals.icu/synthetic");
      trace.push("window:store");
      return { manifest };
    });
    const window = runtime.runWindow();
    const write = runtime.runActivityWrite(
      async () => {
        trace.push("write");
        return "written";
      },
      () => [],
    );
    const outside = runtime.runOutsideWindow(async () => {
      trace.push("outside");
    });
    const after = runtime.runWindowAfter(async () => {
      trace.push("after");
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(trace).toEqual(["window:request"]);
    answerProvider(new Response("{}"));
    await Promise.all([window, write, outside, after]);
    expect(trace).toEqual(["window:request", "window:store", "write", "outside", "after"]);
    await runtime.close();
  });

  it("aborts and drains a window whose request is in flight when closed", async () => {
    const { runtime, capture, fetch } = await makeRuntime();
    let signal!: AbortSignal;
    fetch.mockImplementationOnce(
      () =>
        new Promise<Response>((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );
    capture.mockImplementationOnce(async (options) => {
      signal = options.budget!.signal;
      await options.baseFetch!("https://intervals.icu/synthetic");
      return { manifest };
    });
    const window = runtime.runWindow();
    while (signal === undefined) await Promise.resolve();
    const behindWindow = runtime.runOutsideWindow(async () => "late");
    const rejectedWindow = expect(window).rejects.toThrow("Store runtime closed.");
    const rejectedLate = expect(behindWindow).rejects.toThrow("Store runtime is closed.");
    await expect(runtime.close()).resolves.toBeUndefined();
    await rejectedWindow;
    await rejectedLate;
    await expect(runtime.runExclusive(async () => "after")).rejects.toThrow(
      "Store runtime is closed.",
    );
  });

  it("does not let failed work poison a later exclusive admission", async () => {
    const { runtime, capture } = await makeRuntime();
    await expect(
      runtime.runWindowAfter(async () => {
        throw new Error("synthetic work failure");
      }),
    ).rejects.toThrow("synthetic work failure");
    expect(capture).not.toHaveBeenCalled();
    await expect(runtime.runWindowAfter(async () => {})).resolves.toMatchObject({
      published: true,
    });
    expect(capture).toHaveBeenCalledTimes(1);
    await expect(runtime.runWindowAfter(null as never)).rejects.toThrow(
      "Window work must be a function.",
    );
    await runtime.close();
  });

  it("aborts and drains pre-window work on close without starting the internal refresh", async () => {
    const { runtime, capture, reference } = await makeRuntime();
    let signal!: AbortSignal;
    let settlements = 0;
    const window = runtime.runWindowAfter(
      (selectedSignal) =>
        new Promise<void>((_, reject) => {
          signal = selectedSignal;
          selectedSignal.addEventListener(
            "abort",
            () => {
              settlements += 1;
              reject(selectedSignal.reason);
            },
            { once: true },
          );
        }),
    );
    while (signal === undefined) await Promise.resolve();
    const rejectedWindow = expect(window).rejects.toThrow("Store runtime closed.");
    const firstClose = runtime.close();
    const secondClose = runtime.close();
    expect(signal.aborted).toBe(true);
    await expect(firstClose).resolves.toBeUndefined();
    await expect(secondClose).resolves.toBeUndefined();
    await rejectedWindow;
    expect(settlements).toBe(1);
    expect(capture).not.toHaveBeenCalled();
    expect(reference.runScheduledOnce).not.toHaveBeenCalled();
    await expect(runtime.runWindowAfter(async () => {})).rejects.toThrow(
      "Store runtime is closed.",
    );
  });

  it("tells only the first of two stops that it stopped the window", async () => {
    const { runtime } = await makeRuntime();
    const window = runtime.runWindowAfter(
      (signal) =>
        new Promise<void>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );
    const stoppedByTheFirst = vi.fn();
    const stoppedByTheSecond = vi.fn();
    const letInAfterTheFirst = runtime.abortActiveWindow(new Error("first"), stoppedByTheFirst);
    const letInAfterTheSecond = runtime.abortActiveWindow(new Error("second"), stoppedByTheSecond);
    await expect(window).rejects.toThrow("first");
    expect(stoppedByTheFirst).toHaveBeenCalledOnce();
    expect(stoppedByTheSecond).not.toHaveBeenCalled();
    letInAfterTheFirst();
    letInAfterTheSecond();
    await runtime.close();
  });

  it("aborts a completed activity write before publication attestation on close", async () => {
    const readonlyStore = emptyReadonlyStore();
    const { runtime } = await makeRuntime(config, undefined, readonlyStore);
    let signal!: AbortSignal;
    const write = runtime.runActivityWrite(
      async (selectedSignal) => {
        signal = selectedSignal;
        await new Promise<void>((resolve) => {
          selectedSignal.addEventListener("abort", () => resolve(), { once: true });
        });
        return "written";
      },
      () => ["a".repeat(64)],
    );
    while (signal === undefined) await Promise.resolve();
    const rejectedWrite = expect(write).rejects.toThrow("Store runtime closed.");
    const close = runtime.close();
    expect(signal.aborted).toBe(true);
    await rejectedWrite;
    await expect(close).resolves.toBeUndefined();
    expect(readonlyStore.all).not.toHaveBeenCalled();
  });

  it("cancels an active window when closed and rejects later windows", async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "store-runtime-close-"));
    roots.push(root);
    const handle = { unref: vi.fn() } as unknown as ReturnType<typeof setTimeout>;
    let signal!: AbortSignal;
    let referenceSignal!: AbortSignal;
    const reference = {
      scheduler: { stop: vi.fn() },
      services: {},
      runScheduledOnce: vi.fn(
        (selectedSignal: AbortSignal) =>
          new Promise<never>((_, reject) => {
            referenceSignal = selectedSignal;
            selectedSignal.addEventListener("abort", () => reject(selectedSignal.reason), {
              once: true,
            });
          }),
      ),
    } as unknown as ReferenceRuntime;
    const runtime = createStoreRuntime({
      env: {},
      config,
      home: {
        root,
        storeDir: join(root, "store"),
        archiveDir: join(root, "archive"),
        configDir: join(root, "config"),
      },
      reference,
      dependencies: {
        capture: vi.fn(
          (options: Parameters<typeof import("../src/capture.js").runReferenceCapture>[0]) => {
            signal = options.budget!.signal;
            return new Promise<WindowCapture>((_, reject) => {
              signal.addEventListener("abort", () => reject(signal.reason), { once: true });
            });
          },
        ),
        refreshCurves: skipCurveRefresh,
        produce: vi.fn(async () => produced),
        now: () => new Date("1998-07-18T12:00:00.000Z"),
        monotonicNow: () => 1,
        openReadonlyStore: () => emptyReadonlyStore(),
        schedulerDependencies: {
          nowEpochMs: () => new Date("1998-07-18T12:00:00.000Z").getTime(),
          setTimeout: vi.fn(() => handle) as unknown as typeof setTimeout,
          clearTimeout: vi.fn() as unknown as typeof clearTimeout,
        },
      },
    });
    const window = runtime.runWindow();
    const rejectedWindow = expect(window).rejects.toThrow("Store runtime closed.");
    const close = runtime.close();
    expect(signal.aborted).toBe(true);
    expect(referenceSignal.aborted).toBe(true);
    await expect(close).resolves.toBeUndefined();
    await rejectedWindow;
    await expectNothingPublished(runtime);
    await expect(runtime.runWindow()).rejects.toThrow("Store runtime is closed.");
  });

  it("shares close, aborts active work, rejects queued work, and closes the reader once", async () => {
    const readonlyStore = emptyReadonlyStore();
    const { runtime } = await makeRuntime(config, undefined, readonlyStore);
    await runtime.athleteData.listActivities({ start: "1998-07-01", end: "1998-07-18" });
    const active = runtime.runExclusive(
      (signal) =>
        new Promise<void>((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );
    const queued = runtime.runExclusive(async () => "queued");
    const activeRejection = expect(active).rejects.toThrow("Store runtime closed.");
    const queuedRejection = expect(queued).rejects.toThrow("Store runtime is closed.");
    const first = runtime.close();
    const second = runtime.close();
    expect(first).toBe(second);
    await expect(first).resolves.toBeUndefined();
    await activeRejection;
    await queuedRejection;
    expect(readonlyStore.close).toHaveBeenCalledTimes(1);
  });
});
