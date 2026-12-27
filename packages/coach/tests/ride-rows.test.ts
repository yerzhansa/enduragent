import { describe, expect, it, onTestFinished } from "vitest";
import { createRideFileLapRepository } from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { landIcuStreams } from "../../../apps/desktop/tests/helpers/icu-ftp-fake.js";
import type { RideFileAnswer, RideIntervalsAnswer } from "../src/ride-file-icu.js";
import { createRideRows } from "../src/ride-rows.js";
import { fitFile } from "./helpers/fit-file.js";
import { reviewRideExternal, reviewRideStart, seedReviewRide } from "./helpers/review-ride.js";

const RIDE = "a".repeat(64);
const DATE_KEY = 19_980_819;
const START_S = reviewRideStart(DATE_KEY);
const PROVIDER_ID = reviewRideExternal(RIDE, DATE_KEY);
const NOW_MS = 903_600_000_000;
const GENERATED_PATH = "1998/generated.fit";

const HEAD_UNIT_FILE = fitFile({
  laps: [
    {
      startS: START_S,
      elapsedS: 600,
      averagePowerW: 163,
      maxPowerW: 240,
      averageHeartRateBpm: 136,
      maxHeartRateBpm: 148,
    },
    {
      startS: START_S + 600,
      elapsedS: 1_200,
      timerS: 1_180,
      averagePowerW: 215,
      maxPowerW: 311,
      averageHeartRateBpm: 155,
      maxHeartRateBpm: 166,
    },
  ],
  recordOffsetsS: [0, 600, 1_799],
});

const GENERATED_FILE = fitFile({
  laps: [{ startS: START_S, elapsedS: 1_800, averagePowerW: 198, averageHeartRateBpm: 149 }],
  recordOffsetsS: [0, 1_799],
});

const ICU_INTERVALS = {
  id: PROVIDER_ID,
  icu_intervals: [
    {
      type: "WORK",
      start_time: 600,
      elapsed_time: 1_200,
      average_watts: 214,
      average_heartrate: 155,
      label: null,
      segment_effort_ids: [],
      nested: { dropped: true },
    },
  ],
  icu_groups: [],
};

interface Answers {
  file: () => Promise<RideFileAnswer>;
  intervals: () => Promise<RideIntervalsAnswer>;
  generated: () => Promise<Uint8Array>;
}

async function harness(overrides: Partial<Answers> = {}, options: { typedIn?: boolean } = {}) {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  onTestFinished(async () => {
    await store.close();
  });
  await seedReviewRide(store, RIDE, DATE_KEY, {
    dated: true,
    ...(options.typedIn === true ? { source: "MANUAL" } : {}),
  });
  const answers: Answers = {
    file: async () => ({ kind: "file", bytes: HEAD_UNIT_FILE }),
    intervals: async () => ({ kind: "intervals", payload: ICU_INTERVALS }),
    generated: async () => {
      throw new Error("No generated file.");
    },
    ...overrides,
  };
  const requests: string[] = [];
  const warned: string[] = [];
  let nowMs = NOW_MS;
  const rows = createRideRows({
    store,
    file: {
      read: (id) => {
        requests.push(`file ${id}`);
        return answers.file();
      },
    },
    intervals: {
      intervals: (id) => {
        requests.push(`intervals ${id}`);
        return answers.intervals();
      },
    },
    archive: {
      readArtifact: (relPath) => {
        requests.push(`archive ${relPath}`);
        return answers.generated();
      },
    },
    now: () => nowMs,
    logger: { warn: (event) => warned.push(event) },
    fetchWaitMs: 5_000,
  });
  return {
    store,
    rows,
    requests,
    warned,
    later: (ms: number) => {
      nowMs += ms;
    },
    generatedFile: () =>
      store.run(
        "INSERT INTO source_artifact(artifact_key,source,lane,external_id,artifact_kind,archive_address,archive_rel_path,archive_epoch_s) VALUES(?,?,?,?,?,?,?,?)",
        [
          "9".repeat(64),
          "intervals-icu",
          "bulk-fit",
          PROVIDER_ID,
          "raw_file",
          "8".repeat(64),
          GENERATED_PATH,
          START_S,
        ],
      ),
  };
}

describe("a ride's laps and intervals", () => {
  it("reads the laps from the original file and the intervals from intervals.icu, with their numbers", async () => {
    const test = await harness();

    const read = await test.rows.read(RIDE, { fetch: true });

    expect(read?.rideStartS).toBe(START_S);
    expect(read?.laps).toEqual({
      kind: "rows",
      source: "original-file",
      vocabulary: "fit",
      readAtMs: NOW_MS,
      rows: [
        {
          timestamp: START_S + 600,
          start_time: START_S,
          total_elapsed_time: 600,
          total_timer_time: 600,
          avg_heart_rate: 136,
          max_heart_rate: 148,
          avg_power: 163,
          max_power: 240,
        },
        {
          timestamp: START_S + 1_800,
          start_time: START_S + 600,
          total_elapsed_time: 1_200,
          total_timer_time: 1_180,
          avg_heart_rate: 155,
          max_heart_rate: 166,
          avg_power: 215,
          max_power: 311,
        },
      ],
    });
    expect(read?.intervals).toEqual({
      kind: "rows",
      source: "intervals-icu",
      vocabulary: "intervals-icu",
      readAtMs: NOW_MS,
      rows: [
        {
          type: "WORK",
          start_time: 600,
          elapsed_time: 1_200,
          average_watts: 214,
          average_heartrate: 155,
          segment_effort_ids: [],
        },
      ],
    });
    expect(test.requests.sort()).toEqual([`file ${PROVIDER_ID}`, `intervals ${PROVIDER_ID}`]);
  });

  it("answers from the store the second time, without asking intervals.icu again", async () => {
    const test = await harness();
    const first = await test.rows.read(RIDE, { fetch: true });
    test.requests.length = 0;

    expect(await test.rows.read(RIDE, { fetch: true })).toEqual(first);
    expect(await test.rows.read(RIDE, { fetch: false })).toEqual(first);
    expect(test.requests).toEqual([]);
  });

  it("downloads nothing when it is only asked for what is stored", async () => {
    const test = await harness();

    expect(await test.rows.read(RIDE, { fetch: false })).toEqual({
      rideStartS: START_S,
      laps: { kind: "none", reason: "not-read" },
      intervals: { kind: "none", reason: "not-read" },
    });
    expect(test.requests).toEqual([]);
  });

  it("reads the file again when its laps were stored as times only", async () => {
    const test = await harness();
    await test.store.transaction(() =>
      createRideFileLapRepository(test.store).save(RIDE, {
        kind: "file",
        readAtMs: 1,
        laps: [{ startUtc: START_S, elapsedS: 1_800, timerS: 1_800 }],
      }),
    );

    const stored = await test.rows.read(RIDE, { fetch: false });
    const read = await test.rows.read(RIDE, { fetch: true });

    expect(stored?.laps).toMatchObject({
      kind: "rows",
      source: "times-only",
      rows: [{ start_time: START_S, total_elapsed_time: 1_800, total_timer_time: 1_800 }],
    });
    expect(read?.laps).toMatchObject({ kind: "rows", source: "original-file" });
    expect(read?.laps.kind === "rows" ? read.laps.rows.map((row) => row.avg_power) : []).toEqual([
      163, 215,
    ]);
    expect(test.requests.filter((request) => request.startsWith("file"))).toHaveLength(1);
  });

  it("keeps the times-only laps when the file cannot be downloaded again", async () => {
    const test = await harness({ file: () => Promise.reject(new Error("offline")) });
    await test.store.transaction(() =>
      createRideFileLapRepository(test.store).save(RIDE, {
        kind: "file",
        readAtMs: 1,
        laps: [{ startUtc: START_S, elapsedS: 1_800, timerS: 1_800 }],
      }),
    );

    const read = await test.rows.read(RIDE, { fetch: true });

    expect(read?.laps).toMatchObject({ kind: "rows", source: "times-only" });
    expect(test.warned).toContain("ride_rows_file_not_read");
  });

  it("calculates a lap's missing power and heart rate from the ride's samples, and says which", async () => {
    const test = await harness({
      file: async () => ({
        kind: "file",
        bytes: fitFile({
          laps: [
            { startS: START_S, elapsedS: 4, averagePowerW: 163, maxPowerW: 240 },
            { startS: START_S + 4, elapsedS: 4 },
          ],
          recordOffsetsS: [0, 7],
        }),
      }),
    });
    await landIcuStreams(test.store, PROVIDER_ID, {
      time: [0, 1, 2, 3, 4, 5, 6, 7],
      watts: [100, 100, 100, 100, 200, null, 300, 300],
      heartrate: [120, 122, 124, 126, 150, 152, null, 154],
    });

    const read = await test.rows.read(RIDE, { fetch: true });

    expect(read?.laps).toMatchObject({
      kind: "rows",
      source: "original-file",
      rows: [
        {
          avg_power: 163,
          max_power: 240,
          avg_heart_rate: 123,
          max_heart_rate: 126,
        },
        {
          avg_power: 200,
          max_power: 300,
          avg_heart_rate: 152,
          max_heart_rate: 154,
        },
      ],
      calculated: [
        ["avg_heart_rate", "max_heart_rate"],
        ["avg_power", "max_power", "avg_heart_rate", "max_heart_rate"],
      ],
    });
  });

  it("leaves a lap as the file wrote it when the ride has no samples", async () => {
    const test = await harness({
      file: async () => ({
        kind: "file",
        bytes: fitFile({ laps: [{ startS: START_S, elapsedS: 600 }], recordOffsetsS: [0, 599] }),
      }),
    });

    const read = await test.rows.read(RIDE, { fetch: true });

    expect(read?.laps).toMatchObject({ kind: "rows", source: "original-file" });
    expect(read?.laps.kind === "rows" ? read.laps.calculated : null).toBeUndefined();
    expect(read?.laps.kind === "rows" ? read.laps.rows[0]?.avg_power : null).toBeUndefined();
  });

  it("uses the intervals in the synced ride file when intervals.icu cannot be reached", async () => {
    const test = await harness({
      intervals: () => Promise.reject(new Error("offline")),
      generated: async () => GENERATED_FILE,
    });
    await test.generatedFile();

    const read = await test.rows.read(RIDE, { fetch: true });

    expect(read?.intervals).toMatchObject({
      kind: "rows",
      source: "intervals-icu-file",
      vocabulary: "fit",
      readAtMs: null,
      rows: [{ start_time: START_S, total_elapsed_time: 1_800, avg_power: 198 }],
    });
    expect(test.warned).toContain("ride_rows_intervals_not_read");
    expect(test.requests).toContain(`archive ${GENERATED_PATH}`);
  });

  it("asks intervals.icu for the intervals again once the stored ones are 15 minutes old", async () => {
    const test = await harness();
    await test.rows.read(RIDE, { fetch: true });
    const asked = () => test.requests.filter((request) => request.startsWith("intervals")).length;

    test.later(899_999);
    await test.rows.read(RIDE, { fetch: true });
    expect(asked()).toBe(1);

    test.later(1);
    const read = await test.rows.read(RIDE, { fetch: true });
    expect(asked()).toBe(2);
    expect(read?.intervals).toMatchObject({ kind: "rows", readAtMs: NOW_MS + 900_000 });
  });

  it("keeps the stored intervals when a later download fails", async () => {
    let fail = false;
    const test = await harness({
      intervals: () =>
        fail
          ? Promise.reject(new Error("offline"))
          : Promise.resolve({ kind: "intervals", payload: ICU_INTERVALS }),
    });
    await test.rows.read(RIDE, { fetch: true });
    fail = true;
    test.later(900_000);

    const read = await test.rows.read(RIDE, { fetch: true });

    expect(read?.intervals).toMatchObject({
      kind: "rows",
      source: "intervals-icu",
      readAtMs: NOW_MS,
    });
  });

  it("says a ride with no original file has no file, and never asks again", async () => {
    const test = await harness({ file: async () => ({ kind: "none" }) });

    const read = await test.rows.read(RIDE, { fetch: true });
    await test.rows.read(RIDE, { fetch: true });

    expect(read?.laps).toEqual({ kind: "none", reason: "no-file" });
    expect(test.requests.filter((request) => request.startsWith("file"))).toHaveLength(1);
  });

  it("says a ride intervals.icu has no intervals for has none recorded", async () => {
    const test = await harness({ intervals: async () => ({ kind: "none" }) });

    const read = await test.rows.read(RIDE, { fetch: true });

    expect(read?.intervals).toEqual({ kind: "none", reason: "not-recorded" });
  });

  it("refuses an intervals answer that is not a list of intervals", async () => {
    const test = await harness({
      intervals: async () => ({ kind: "intervals", payload: { icu_intervals: "none" } }),
    });

    const read = await test.rows.read(RIDE, { fetch: true });

    expect(read?.intervals).toEqual({ kind: "none", reason: "not-read" });
    expect(test.warned).toContain("ride_rows_intervals_not_read");
  });

  it("asks intervals.icu for nothing about a ride that was typed in", async () => {
    const test = await harness({}, { typedIn: true });

    expect(await test.rows.read(RIDE, { fetch: true })).toEqual({
      rideStartS: START_S,
      laps: { kind: "none", reason: "not-recorded" },
      intervals: { kind: "none", reason: "not-recorded" },
    });
    expect(test.requests).toEqual([]);
  });

  it("stops waiting for a slow download, and has its answer on the next read", async () => {
    let answer: (value: RideIntervalsAnswer) => void = () => undefined;
    const slow = new Promise<RideIntervalsAnswer>((resolve) => {
      answer = resolve;
    });
    const store = openSqliteStorage(":memory:");
    await runMigrations(store, MIGRATIONS);
    onTestFinished(async () => {
      await store.close();
    });
    await seedReviewRide(store, RIDE, DATE_KEY, { dated: true });
    const rows = createRideRows({
      store,
      file: { read: async () => ({ kind: "none" }) },
      intervals: { intervals: () => slow },
      archive: { readArtifact: () => Promise.reject(new Error("No generated file.")) },
      now: () => NOW_MS,
      fetchWaitMs: 20,
    });

    const first = await rows.read(RIDE, { fetch: true });
    answer({ kind: "intervals", payload: ICU_INTERVALS });
    await slow;
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = await rows.read(RIDE, { fetch: false });

    expect(first?.intervals).toEqual({ kind: "none", reason: "not-read" });
    expect(second?.intervals).toMatchObject({ kind: "rows", source: "intervals-icu" });
  });

  it("knows nothing about a ride that is not in the store", async () => {
    const test = await harness();

    expect(await test.rows.read("b".repeat(64), { fetch: true })).toBeUndefined();
    expect(test.requests).toEqual([]);
  });
});
