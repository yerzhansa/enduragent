import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { PlanCalendarRpcResultSchema } from "@enduragent/coach-contract";
import { createNodeImportRuntime } from "@enduragent/kernel-node/ingest";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { mapActivityLanding } from "@enduragent/sync-intervals-icu";
import { createMemoryPlanCalendar } from "../../../apps/desktop/tests/helpers/plan-calendar-fake.js";
import { createPlanCalendarOperations } from "../src/plan-calendar-operations.js";
import { fitFile } from "./helpers/fit-file.js";
import { NO_PLAN_CHANGES } from "./helpers/no-plan-changes.js";

const DAY = 19980318;
const START_S = Date.parse("1998-03-18T06:00:00Z") / 1_000;
const RIDE_S = 3_420;

const INTERVALS_ACTIVITY = {
  id: "i199818",
  name: "Synthetic Threshold 4x8 (cut short)",
  type: "Ride",
  sub_type: null,
  source: "UPLOAD",
  file_type: "fit",
  device_name: "Synthetic head unit",
  start_date: "1998-03-18T06:00:00Z",
  start_date_local: "1998-03-18T07:00:00",
  moving_time: RIDE_S,
  elapsed_time: RIDE_S,
  distance: 31_200,
  device_watts: true,
  has_heartrate: true,
  icu_training_load: 60,
  power_load: 60,
  hr_load: 52,
  icu_ftp: 250,
  icu_average_watts: 178,
  icu_weighted_avg_watts: 198,
  icu_joules: 608_814,
  icu_power_zones: [55, 75, 90, 105, 120, 150, 999],
  icu_zone_times: [
    { id: "Z1", secs: 1_141 },
    { id: "Z2", secs: 1_066 },
    { id: "Z3", secs: 25 },
    { id: "Z4", secs: 1_189 },
    { id: "Z5", secs: 0 },
    { id: "Z6", secs: 0 },
    { id: "Z7", secs: 0 },
    { id: "SS", secs: 0 },
  ],
  icu_hr_zone_times: [1_728, 565, 179, 949, 0, 0, 0],
  average_heartrate: 143,
  max_heartrate: 166,
  icu_rpe: null,
  stream_types: ["time", "watts", "cadence", "heartrate", "distance", "velocity_smooth"],
};

const FIT_SUMMARY = '{"developer_fields":[],"trigger":null}';

async function intervalsRideStore() {
  const root = await mkdtemp(join(tmpdir(), "ride-facts-after-file-"));
  const store = openSqliteStorage(join(root, "store.db"));
  onTestFinished(async () => {
    await store.close();
    await rm(root, { recursive: true, force: true });
  });
  await runMigrations(store, MIGRATIONS);
  const node = createNodeImportRuntime({ archiveDir: join(root, "archive"), store });
  const archiveInstant = { epochSeconds: START_S };
  const archive = await node.archive.writeSnapshot(INTERVALS_ACTIVITY, archiveInstant);
  await node.importBatchWithReport({
    files: [],
    platform_records: [
      await mapActivityLanding({ normalized: INTERVALS_ACTIVITY, archiveInstant, archive }),
    ],
  });
  const operations = createPlanCalendarOperations({
    store,
    calendar: createMemoryPlanCalendar(),
    identity: {
      deviceId: async () => "ride-facts-test-device",
      newUlid: () => "0".repeat(26),
      hlcStamp: () => ({ physicalMs: 890_000_000_000, counter: 1 }),
    },
    changes: NO_PLAN_CHANGES,
    todayDateKey: () => DAY,
    now: () => 890_000_000_000,
    calendarConnected: () => true,
    dateKeyOfMs: () => DAY,
    changed: async () => undefined,
    drainIdle: async () => undefined,
    logger: { warn: () => undefined },
  });
  const ride = async () => {
    const read = PlanCalendarRpcResultSchema.parse(
      await operations["plan.calendar"]({
        action: "rides",
        startDateKey: DAY - 7,
        endDateKey: DAY,
      }),
    );
    if (read.status !== "rides") throw new Error("Expected rides");
    expect(read.rides).toHaveLength(1);
    return read.rides[0]!;
  };
  const landRideFile = async () => {
    const bytes = fitFile({
      laps: [{ startS: START_S, elapsedS: RIDE_S }],
      recordOffsetsS: Array.from({ length: RIDE_S / 60 + 1 }, (_, index) => index * 60),
    });
    await node.importBatchWithReport({
      files: [{ input_path: "synthetic-ride.fit", readBytes: async () => bytes, ext: "fit" }],
      platform_records: [],
    });
  };
  const landSecondIntervalsActivity = async (activity: typeof INTERVALS_ACTIVITY) => {
    const snapshot = await node.archive.writeSnapshot(activity, archiveInstant);
    await node.importBatchWithReport({
      files: [],
      platform_records: [
        await mapActivityLanding({ normalized: activity, archiveInstant, archive: snapshot }),
      ],
    });
  };
  const sessions = () =>
    store.all(
      `SELECT s.session_key, s.summary_json,
  (SELECT count(*) FROM source_record sr
   WHERE sr.session_key = s.session_key AND sr.source = 'intervals-icu') AS intervals_records
FROM session s`,
    );
  return { store, ride, landRideFile, landSecondIntervalsActivity, sessions };
}

describe("a ride's intervals.icu facts once its ride file lands", () => {
  it("keeps weighted power, power zones and the ride's FTP after the FIT file wins the merge", async () => {
    const test = await intervalsRideStore();
    expect(await test.ride()).toMatchObject({
      weightedPowerW: 198,
      powerZoneSeconds: [1_141, 1_066, 25, 1_189, 0, 0, 0],
      ftp: { kind: "known", watts: 250 },
    });

    await test.landRideFile();

    const sessions = await test.sessions();
    expect(sessions, "the ride file and the intervals.icu activity are one ride").toHaveLength(1);
    expect(sessions[0]).toMatchObject({ intervals_records: 1, summary_json: FIT_SUMMARY });
    expect(await test.ride()).toMatchObject({
      intervalsActivityId: INTERVALS_ACTIVITY.id,
      weightedPowerW: 198,
      powerZoneSeconds: [1_141, 1_066, 25, 1_189, 0, 0, 0],
      ftp: { kind: "known", watts: 250 },
    });
  });

  it("reads every number from one activity when two intervals.icu activities are one ride", async () => {
    const test = await intervalsRideStore();
    await test.landRideFile();

    await test.landSecondIntervalsActivity({
      ...INTERVALS_ACTIVITY,
      id: "i199819",
      icu_ftp: 262,
      icu_weighted_avg_watts: 205,
    });

    const sessions = await test.sessions();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ intervals_records: 2 });
    const ride = await test.ride();
    expect([
      [198, 250],
      [205, 262],
    ]).toContainEqual([ride.weightedPowerW, ride.ftp.kind === "known" ? ride.ftp.watts : null]);
  });
});
