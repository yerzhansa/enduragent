import { describe, expect, it, onTestFinished, vi } from "vitest";
import { canonicalJson } from "@enduragent/kernel/archive";
import { PlanCalendarRpcResultSchema } from "@enduragent/coach-contract";
import { encodeStream } from "@enduragent/kernel/ingest";
import {
  createPlanRepository,
  createPlanWorkoutMatchRepository,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { workoutContent } from "@enduragent/sport-cycling";
import { landIcuStreams } from "../../../apps/desktop/tests/helpers/icu-ftp-fake.js";
import { createMemoryPlanCalendar } from "../../../apps/desktop/tests/helpers/plan-calendar-fake.js";
import { createPlanCalendarOperations } from "../src/plan-calendar-operations.js";

const MONDAY = 19980112;
const TODAY = 19980114;
const PLAN_ID = `${"0".repeat(25)}P`;
const CONTROLLED_EFFORT = `${"0".repeat(24)}11`;
const NO_CONTENT = `${"0".repeat(24)}12`;
const FTP_TEST = `${"0".repeat(24)}13`;
const RIDE = "a".repeat(64);
const OTHER_RIDE = "b".repeat(64);
const START_S = Date.parse("1998-01-14T06:40:00Z") / 1_000;
const PROVIDER_ID = "i199801";

interface Part {
  readonly seconds: number;
  readonly watts: number | null;
  readonly bpm?: number;
}

interface IntervalsRecord {
  readonly averageWatts?: number | null;
  readonly startS?: number;
  readonly sessionKey?: string;
}

const AS_PLANNED: readonly Part[] = [
  { seconds: 600, watts: 140, bpm: 118 },
  { seconds: 360, watts: 228, bpm: 151 },
  { seconds: 180, watts: 126, bpm: 132 },
  { seconds: 360, watts: 230, bpm: 154 },
  { seconds: 180, watts: 125, bpm: 134 },
  { seconds: 360, watts: 231, bpm: 156 },
  { seconds: 180, watts: 124, bpm: 135 },
  { seconds: 480, watts: 112, bpm: 121 },
];

const FTP_TEST_RIDE: readonly Part[] = [
  { seconds: 840, watts: 150, bpm: 125 },
  { seconds: 60, watts: 280, bpm: 150 },
  { seconds: 120, watts: 126, bpm: 135 },
  { seconds: 60, watts: 282, bpm: 155 },
  { seconds: 120, watts: 124, bpm: 138 },
  { seconds: 300, watts: 125, bpm: 130 },
  { seconds: 1_080, watts: 291, bpm: 172 },
  { seconds: 900, watts: 112, bpm: 128 },
];

function workout(id: string, dateKey: number, durationS: number, structureJson: string) {
  const record: PlanWorkoutRecord = {
    id,
    planId: PLAN_ID,
    dateKey,
    sport: "Ride",
    name: "Controlled effort",
    durationS,
    structureJson,
    origin: "coach",
    deviceId: "test-device",
    hlcPhysicalMs: 1,
    hlcCounter: 0,
  };
  return record;
}

async function harness() {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  onTestFinished(async () => {
    await store.close();
  });
  let sequence = 500;
  const changed = vi.fn(async (): Promise<void> => undefined);
  const operations = createPlanCalendarOperations({
    store,
    calendar: createMemoryPlanCalendar(),
    identity: {
      deviceId: async () => "detail-test-device",
      newUlid: () => String(++sequence).padStart(26, "0"),
      hlcStamp: () => ({ physicalMs: 884_764_800_000, counter: ++sequence }),
    },
    applyChange: async () => {
      throw new TypeError("Plan Changes are not used here");
    },
    todayDateKey: () => TODAY,
    now: () => 884_764_800_000,
    calendarConnected: () => true,
    dateKeyOfMs: () => TODAY,
    changed,
  });
  await createPlanRepository(store).replace(
    {
      id: PLAN_ID,
      originId: null,
      name: "Synthetic base",
      primaryGoal: "Ride longer",
      startDateKey: MONDAY,
      targetDateKey: null,
      status: "active",
      kind: "full_plan",
      totalWeeks: 12,
      weekStartDay: 1,
      structureJson: "{}",
      createdAtMs: 1,
      updatedAtMs: 1,
      deviceId: "test-device",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    },
    [
      workout(
        CONTROLLED_EFFORT,
        TODAY,
        2_700,
        canonicalJson({ content: workoutContent("hard", 45) }),
      ),
      workout(NO_CONTENT, TODAY - 1, 3_600, "{}"),
      workout(
        FTP_TEST,
        TODAY - 2,
        3_600,
        canonicalJson({ content: workoutContent("ftp-test", 60) }),
      ),
    ],
  );
  await store.run(
    `INSERT INTO planning_plan (plan_id,status,version,current_revision_number,activated_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
     VALUES (?,'active',1,1,1,1,'test-device',1,0)`,
    [PLAN_ID],
  );
  const intervalsRecord = async (
    externalId: string,
    index: number,
    { averageWatts = 171, startS = START_S, sessionKey = RIDE }: IntervalsRecord = {},
  ) => {
    const artifact = `${"f".repeat(63)}${index}`;
    await store.run(
      "INSERT INTO source_artifact(artifact_key,source,lane,external_id,artifact_kind,archive_address,archive_rel_path,archive_epoch_s) VALUES(?,?,?,?,?,?,?,?)",
      [
        artifact,
        "intervals-icu",
        "activities",
        externalId,
        "snapshot",
        "d".repeat(64),
        `1998/${artifact}.json.gz`,
        START_S,
      ],
    );
    await store.run(
      "INSERT INTO source_record(id,workout_key,session_key,source,external_id,raw_sha256,quality_rank,payload_json,artifact_key) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        `${"e".repeat(63)}${index}`,
        sessionKey,
        sessionKey,
        "intervals-icu",
        externalId,
        "c".repeat(64),
        1,
        canonicalJson({
          activity: {
            id: externalId,
            name: "Controlled effort",
            icu_training_load: 48,
            ...(averageWatts === null ? {} : { average_watts: averageWatts }),
            average_heartrate: 140,
            start_date_local: "1998-01-14T07:40:00",
            type: "Ride",
          },
          concerns: {},
          dedup: {
            distance_m: 24_100,
            duration_s: 2_700,
            is_transition: false,
            sport_family: "cycling",
            start_utc: startS,
          },
          schema_version: 1,
        }),
        artifact,
      ],
    );
  };
  const ride = async (
    parts: readonly Part[],
    summary: Record<string, unknown> = {},
    averageWatts: number | null = 171,
  ) => {
    const seconds = parts.reduce((sum, part) => sum + part.seconds, 0);
    await store.run(
      "INSERT INTO workout (workout_key, start_utc, tz_offset_s, name, dedup_cluster_id) VALUES (?, ?, 3600, NULL, ?)",
      [RIDE, START_S, RIDE],
    );
    await store.run(
      `INSERT INTO session (session_key, workout_key, session_seq, sport, sub_sport, start_utc, tz_offset_s,
        local_date_key, moving_s, distance_m, is_transition, summary_json)
       VALUES (?, ?, 0, 'cycling', 'road', ?, 3600, ?, ?, 24100, 0, ?)`,
      [RIDE, RIDE, START_S, TODAY, seconds, JSON.stringify(summary)],
    );
    await intervalsRecord(PROVIDER_ID, 0, { averageWatts });
  };
  const laps = async (seconds: readonly number[]) => {
    let at = START_S;
    for (const [index, length] of seconds.entries()) {
      await store.run(
        "INSERT INTO lap (lap_key, session_key, lap_seq, start_utc, elapsed_s, timer_s, distance_m, summary_json) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)",
        [index.toString(16).padStart(64, "0"), RIDE, index, at, length, length],
      );
      at += length;
    }
  };
  const samples = (parts: readonly Part[]) =>
    parts.flatMap((part) =>
      Array.from({ length: part.seconds }, () => ({ watts: part.watts, bpm: part.bpm ?? null })),
    );
  const fileStreams = async (parts: readonly Part[]) => {
    const ridden = samples(parts);
    const channels: [string, "time" | "value", (number | null)[]][] = [
      ["time", "time", ridden.map((_, offset) => START_S + offset)],
      ["power", "value", ridden.map(({ watts }) => watts)],
      ["heart_rate", "value", ridden.map(({ bpm }) => bpm)],
    ];
    for (const [index, [channel, kind, values]] of channels.entries()) {
      if (values.every((value) => value === null)) continue;
      const encoded = encodeStream(kind, values);
      await store.run(
        "INSERT INTO stream (stream_key, session_key, channel, encoding, sample_rate, n, data) VALUES (?, ?, ?, ?, NULL, ?, ?)",
        [`${index}`.padStart(64, "b"), RIDE, channel, encoded.encoding, encoded.n, encoded.data],
      );
    }
  };
  const intervalsStreams = async (parts: readonly Part[], providerActivityId = PROVIDER_ID) => {
    const ridden = samples(parts);
    await landIcuStreams(store, providerActivityId, {
      time: ridden.map((_, offset) => offset),
      watts: ridden.map(({ watts }) => watts),
      heartrate: ridden.map(({ bpm }) => bpm),
    });
  };
  const matches = createPlanWorkoutMatchRepository(store);
  const match = async (
    planWorkoutId: string,
    decision: "confirmed" | "suggested",
    providerActivityId = PROVIDER_ID,
  ) =>
    matches.observe({
      id: `${"0".repeat(24)}M1`,
      planId: PLAN_ID,
      planWorkoutId,
      activityId: RIDE,
      providerActivityId,
      providerEventId: null,
      source: "heuristic",
      decision,
      activityDateKey: TODAY,
      activitySport: "cycling",
      activityDurationS: 2_700,
      observedAtMs: 1,
      decidedAtMs: decision === "confirmed" ? 1 : null,
      deviceId: "test-device",
      hlcPhysicalMs: 1,
      hlcCounter: 0,
    });
  const rematch = async (planWorkoutId: string) =>
    PlanCalendarRpcResultSchema.parse(
      await operations["plan.calendar"]({
        action: "decide-ride",
        planId: PLAN_ID,
        activityId: RIDE,
        expected: { kind: "none" },
        decision: { kind: "rematch", planWorkoutId },
      }),
    );
  const detail = async () => {
    const read = PlanCalendarRpcResultSchema.parse(
      await operations["plan.calendar"]({ action: "ride-plan-detail", activityId: RIDE }),
    );
    if (read.status !== "ride-plan-detail") throw new Error("Expected a ride plan detail");
    return read.detail;
  };
  const stepsOf = async () => {
    const read = await detail();
    if (read.kind !== "steps") throw new Error("Expected steps");
    return read;
  };
  return {
    store,
    ride,
    intervalsRecord,
    laps,
    fileStreams,
    intervalsStreams,
    match,
    matches,
    rematch,
    detail,
    stepsOf,
    changed,
  };
}

describe("plan.calendar ride-plan-detail", () => {
  it("lines a controlled effort's laps up one to one with its steps", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.laps(AS_PLANNED.map((part) => part.seconds));
    await test.fileStreams(AS_PLANNED);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    expect(read.ftpWatts).toBe(250);
    expect(read.whole).toEqual({
      plannedS: 2_700,
      plannedLoad: workoutContent("hard", 45)?.load,
      doneS: 2_700,
      doneLoad: 48,
      doneAveragePowerW: 171,
      length: { kind: "as-planned" },
    });
    expect(read.steps.map((step) => [step.part, step.startS, step.seconds, step.watts])).toEqual([
      ["warm-up", 0, 600, { kind: "range", low: 113, high: 163 }],
      ["interval", 600, 360, { kind: "range", low: 220, high: 235 }],
      ["recovery", 960, 180, { kind: "steady", watts: 125 }],
      ["interval", 1_140, 360, { kind: "range", low: 220, high: 235 }],
      ["recovery", 1_500, 180, { kind: "steady", watts: 125 }],
      ["interval", 1_680, 360, { kind: "range", low: 220, high: 235 }],
      ["recovery", 2_040, 180, { kind: "steady", watts: 125 }],
      ["cool-down", 2_220, 480, { kind: "steady", watts: 113 }],
    ]);
    expect(read.alignedBy.kind).toBe("laps");
    if (read.alignedBy.kind !== "laps") return;
    expect(read.alignedBy.slots[1]).toEqual({
      firstStep: 1,
      lastStep: 1,
      plannedS: 360,
      done: {
        kind: "done",
        seconds: 360,
        averagePowerW: 228,
        averageHeartRateBpm: 151,
        length: { kind: "as-planned" },
        power: { kind: "in-band" },
      },
    });
    expect(read.alignedBy.rows).toEqual([
      { kind: "step", slot: 0 },
      {
        kind: "repeat",
        role: "work",
        reps: [
          { rep: 1, slot: 1 },
          { rep: 2, slot: 3 },
          { rep: 3, slot: 5 },
        ],
        averagePowerW: 230,
      },
      {
        kind: "repeat",
        role: "rest",
        reps: [
          { rep: 1, slot: 2 },
          { rep: 2, slot: 4 },
          { rep: 3, slot: 6 },
        ],
        averagePowerW: 125,
      },
      { kind: "step", slot: 7 },
    ]);
    expect(read.alignedBy.chart.kind).toBe("power");
    expect(read.heartRate).toBeNull();
    expect(test.changed).not.toHaveBeenCalled();
  });

  it("folds the last rest into the cool-down when the file has one lap fewer", async () => {
    const test = await harness();
    const folded = [...AS_PLANNED.slice(0, 6), { seconds: 660, watts: 116, bpm: 125 }];
    await test.ride(folded, { icu_ftp: 250 });
    await test.laps(folded.map((part) => part.seconds));
    await test.fileStreams(folded);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    if (read.alignedBy.kind !== "laps") throw new Error("Expected laps");
    expect(read.alignedBy.slots.at(-1)).toEqual({
      firstStep: 6,
      lastStep: 7,
      plannedS: 660,
      done: {
        kind: "done",
        seconds: 660,
        averagePowerW: 116,
        averageHeartRateBpm: 125,
        length: { kind: "as-planned" },
        power: { kind: "not-judged" },
      },
    });
    expect(
      read.alignedBy.rows.filter((row) => row.kind === "repeat" && row.role === "rest"),
    ).toEqual([
      {
        kind: "repeat",
        role: "rest",
        reps: [
          { rep: 1, slot: 2 },
          { rep: 2, slot: 4 },
        ],
        averagePowerW: 126,
      },
    ]);
    expect(read.alignedBy.rows.at(-1)).toEqual({ kind: "step", slot: 6 });
  });

  it("compares only the whole ride and draws the series by time when the laps don't fit", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.laps([900, 900, 900]);
    await test.fileStreams(AS_PLANNED);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    expect(read.alignedBy.kind).toBe("time");
    if (read.alignedBy.kind !== "time" || read.alignedBy.chart.kind !== "power") {
      throw new Error("Expected a time chart");
    }
    expect(read.alignedBy.reason).toBe("laps-dont-match");
    expect(read.alignedBy.chart.segments.map((segment) => segment.firstStep)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7,
    ]);
    expect(read.alignedBy.chart.segments[1]?.points[0]).toEqual([0, 228]);
    expect(read.whole.length).toEqual({ kind: "as-planned" });
  });

  it("compares only the whole ride when the file has automatic 10-minute laps", async () => {
    const test = await harness();
    const autoLapped = Array.from({ length: 18 }, (_, index) => ({
      seconds: 600,
      watts: 200 + (index % 3) * 10,
      bpm: 140,
    }));
    await test.ride(autoLapped, { icu_ftp: 250 });
    await test.laps(autoLapped.map((part) => part.seconds));
    await test.fileStreams(autoLapped);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    expect(read.alignedBy).toMatchObject({ kind: "time", reason: "laps-dont-match" });
    expect(read.whole).toMatchObject({ plannedS: 2_700, doneS: 10_800 });
  });

  it("uses intervals.icu's streams before the file arrives, past the summary's time stream", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    const encoded = encodeStream("time", [START_S, START_S + 2_700]);
    await test.store.run(
      "INSERT INTO stream (stream_key, session_key, channel, encoding, sample_rate, n, data) VALUES (?, ?, 'time', ?, NULL, ?, ?)",
      ["c".repeat(64), RIDE, encoded.encoding, encoded.n, encoded.data],
    );
    await test.intervalsStreams(AS_PLANNED);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    if (read.alignedBy.kind !== "time" || read.alignedBy.chart.kind !== "power") {
      throw new Error("Expected a time chart");
    }
    expect(read.alignedBy.reason).toBe("no-laps");
    const points = read.alignedBy.chart.segments.flatMap((segment) => segment.points);
    expect(points.length).toBeLessThanOrEqual(300);
    expect(read.alignedBy.chart.segments[3]?.points[0]).toEqual([0, 230]);
  });

  it("reads intervals.icu's streams from the confirmed match's own record", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.intervalsRecord("i1998", 1);
    await test.intervalsStreams(AS_PLANNED);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    if (read.alignedBy.chart.kind !== "power") throw new Error("Expected a chart");
    expect(read.alignedBy.chart.segments[1]?.points[0]).toEqual([0, 228]);
  });

  it("finds intervals.icu's streams under the session's other record after the athlete confirms", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.intervalsRecord("i1998", 1);
    await test.intervalsStreams(AS_PLANNED);

    expect(await test.rematch(CONTROLLED_EFFORT)).toMatchObject({ status: "ride" });
    const stored = await test.matches.readForPlan(PLAN_ID);
    const read = await test.stepsOf();

    expect(stored.map((match) => [match.decision, match.providerActivityId])).toEqual([
      ["confirmed", "i1998"],
    ]);
    if (read.alignedBy.chart.kind !== "power") throw new Error("Expected a chart");
    expect(read.alignedBy.chart.segments[1]?.points[0]).toEqual([0, 228]);
  });

  it("never reads another ride's streams under a stored id that left the session", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.intervalsRecord("i1997", 1, { sessionKey: OTHER_RIDE });
    await test.intervalsStreams(
      AS_PLANNED.map((part) => ({ ...part, watts: 300 })),
      "i1997",
    );
    await test.intervalsStreams(AS_PLANNED);
    await test.match(CONTROLLED_EFFORT, "confirmed", "i1997");

    const read = await test.stepsOf();

    expect(read.alignedBy.chart.kind).toBe("power");
    if (read.alignedBy.chart.kind !== "power") return;
    expect(read.alignedBy.chart.segments[1]?.points[0]).toEqual([0, 228]);
  });

  it("prefers the session's intervals.icu record with power over one with heart rate only", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.intervalsRecord("i1998", 1);
    await test.intervalsStreams(
      AS_PLANNED.map((part) => ({ ...part, watts: null })),
      "i1998",
    );
    await test.intervalsStreams(AS_PLANNED);
    await test.match(CONTROLLED_EFFORT, "confirmed", "i1998");

    const read = await test.stepsOf();

    expect(read.alignedBy.chart.kind).toBe("power");
    if (read.alignedBy.chart.kind !== "power") return;
    expect(read.alignedBy.chart.segments[1]?.points[0]).toEqual([0, 228]);
  });

  it("shifts intervals.icu's streams to the session's start", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.laps(AS_PLANNED.map((part) => part.seconds));
    await test.intervalsRecord("i1998", 1, { startS: START_S + 90 });
    await test.intervalsStreams(
      [{ seconds: 510, watts: 140, bpm: 118 }, ...AS_PLANNED.slice(1)],
      "i1998",
    );
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    if (read.alignedBy.kind !== "laps") throw new Error("Expected laps");
    expect(
      read.alignedBy.slots
        .slice(0, 3)
        .map(({ done }) => (done.kind === "done" ? done.averagePowerW : null)),
    ).toEqual([140, 228, 126]);
  });

  it("reports no laps when a lap in the file has no start time", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.laps(AS_PLANNED.map((part) => part.seconds));
    await test.store.run("UPDATE lap SET start_utc=NULL WHERE lap_seq=3");
    await test.fileStreams(AS_PLANNED);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    expect(read.alignedBy).toMatchObject({ kind: "time", reason: "no-laps" });
  });

  it("returns only the whole ride when there is no stream and no lap", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    expect(read.alignedBy).toEqual({
      kind: "time",
      reason: "no-laps",
      chart: { kind: "none", reason: "no-power" },
    });
    expect(read.whole).toMatchObject({ doneS: 2_700, doneLoad: 48, doneAveragePowerW: 171 });
  });

  it("gives planned watts from the ride's own FTP, and none when it is unknown", async () => {
    const known = await harness();
    await known.ride(AS_PLANNED, { icu_ftp: 300 });
    await known.laps(AS_PLANNED.map((part) => part.seconds));
    await known.fileStreams(AS_PLANNED);
    await known.match(CONTROLLED_EFFORT, "confirmed");
    const unknown = await harness();
    await unknown.ride(AS_PLANNED);
    await unknown.laps(AS_PLANNED.map((part) => part.seconds));
    await unknown.fileStreams(AS_PLANNED);
    await unknown.match(CONTROLLED_EFFORT, "confirmed");

    const withFtp = await known.stepsOf();
    const withoutFtp = await unknown.stepsOf();

    expect(withFtp.ftpWatts).toBe(300);
    expect(withFtp.steps[1]?.watts).toEqual({ kind: "range", low: 264, high: 282 });
    if (withFtp.alignedBy.kind !== "laps") throw new Error("Expected laps");
    expect(withFtp.alignedBy.slots[1]?.done).toMatchObject({
      power: { kind: "below", watts: 36 },
    });
    expect(withoutFtp.ftpWatts).toBeNull();
    expect(withoutFtp.steps.map((step) => step.watts)).toEqual(Array(8).fill(null));
    if (withoutFtp.alignedBy.kind !== "laps") throw new Error("Expected laps");
    expect(withoutFtp.alignedBy.slots[1]?.done).toMatchObject({
      averagePowerW: 228,
      power: { kind: "not-judged" },
    });
    expect(withoutFtp.alignedBy.chart).toEqual({ kind: "none", reason: "no-ftp" });
  });

  it("returns nothing until the match is confirmed", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.laps(AS_PLANNED.map((part) => part.seconds));
    await test.match(CONTROLLED_EFFORT, "suggested");

    expect(await test.detail()).toEqual({ kind: "not-confirmed" });
  });

  it("returns the planned length only for a workout with no content", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.laps(AS_PLANNED.map((part) => part.seconds));
    await test.match(NO_CONTENT, "confirmed");

    expect(await test.detail()).toEqual({
      kind: "no-steps",
      planWorkoutId: NO_CONTENT,
      whole: {
        plannedS: 3_600,
        plannedLoad: null,
        doneS: 2_700,
        doneLoad: 48,
        doneAveragePowerW: 171,
        length: { kind: "short", seconds: 900 },
      },
    });
  });

  it("compares heart-rate zone time for a ride with no power", async () => {
    const test = await harness();
    const unpowered = AS_PLANNED.map((part) => ({ ...part, watts: null }));
    await test.ride(
      unpowered,
      { icu_ftp: 250, icu_hr_zone_times: [600, 700, 900, 400, 100] },
      null,
    );
    await test.laps(unpowered.map((part) => part.seconds));
    await test.fileStreams(unpowered);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    expect(read.heartRate).toEqual({ fromZone: 3, toZone: 4, percent: 48 });
    if (read.alignedBy.kind !== "laps") throw new Error("Expected laps");
    expect(read.alignedBy.chart).toEqual({ kind: "none", reason: "no-power" });
    expect(read.alignedBy.slots[1]?.done).toMatchObject({
      averagePowerW: null,
      averageHeartRateBpm: 151,
    });
  });

  it("judges the FTP test's all-out step on length only", async () => {
    const test = await harness();
    await test.ride(FTP_TEST_RIDE, { icu_ftp: 250 });
    await test.laps(FTP_TEST_RIDE.map((part) => part.seconds));
    await test.fileStreams(FTP_TEST_RIDE);
    await test.match(FTP_TEST, "confirmed");

    const read = await test.stepsOf();

    expect(read.whole).toMatchObject({
      plannedS: 3_600,
      plannedLoad: workoutContent("ftp-test", 60)?.load,
      doneS: 3_480,
      length: { kind: "as-planned" },
    });
    expect(read.steps.map((step) => [step.part, step.startS, step.seconds, step.watts])).toEqual([
      ["warm-up", 0, 840, { kind: "ramp", from: 113, to: 163 }],
      ["interval", 840, 60, { kind: "steady", watts: 275 }],
      ["recovery", 900, 120, { kind: "steady", watts: 125 }],
      ["interval", 1_020, 60, { kind: "steady", watts: 275 }],
      ["recovery", 1_080, 120, { kind: "steady", watts: 125 }],
      ["recovery", 1_200, 300, { kind: "steady", watts: 125 }],
      ["main", 1_500, 1_200, null],
      ["cool-down", 2_700, 900, { kind: "steady", watts: 113 }],
    ]);
    if (read.alignedBy.kind !== "laps") throw new Error("Expected laps");
    expect(
      read.alignedBy.slots.map(({ done }) =>
        done.kind === "done" ? [done.length.kind, done.power.kind] : null,
      ),
    ).toEqual([
      ["as-planned", "not-judged"],
      ["as-planned", "in-band"],
      ["as-planned", "not-judged"],
      ["as-planned", "in-band"],
      ["as-planned", "not-judged"],
      ["as-planned", "not-judged"],
      ["short", "not-judged"],
      ["as-planned", "not-judged"],
    ]);
    expect(read.alignedBy.slots[6]?.done).toEqual({
      kind: "done",
      seconds: 1_080,
      averagePowerW: 291,
      averageHeartRateBpm: 172,
      length: { kind: "short", seconds: 120 },
      power: { kind: "not-judged" },
    });
    expect(read.alignedBy.rows).toEqual([
      { kind: "step", slot: 0 },
      {
        kind: "repeat",
        role: "work",
        reps: [
          { rep: 1, slot: 1 },
          { rep: 2, slot: 3 },
        ],
        averagePowerW: 281,
      },
      {
        kind: "repeat",
        role: "rest",
        reps: [
          { rep: 1, slot: 2 },
          { rep: 2, slot: 4 },
        ],
        averagePowerW: 125,
      },
      { kind: "step", slot: 5 },
      { kind: "step", slot: 6 },
      { kind: "step", slot: 7 },
    ]);
    expect(read.alignedBy.chart.kind).toBe("power");
  });

  it("gives an FTP test ride with no power no heart-rate comparison", async () => {
    const test = await harness();
    const unpowered = FTP_TEST_RIDE.map((part) => ({ ...part, watts: null }));
    await test.ride(
      unpowered,
      { icu_ftp: 250, icu_hr_zone_times: [600, 700, 900, 400, 100] },
      null,
    );
    await test.laps(unpowered.map((part) => part.seconds));
    await test.fileStreams(unpowered);
    await test.match(FTP_TEST, "confirmed");

    const read = await test.stepsOf();

    expect(read.heartRate).toBeNull();
    expect(read.alignedBy.chart).toEqual({ kind: "none", reason: "no-power" });
  });
});
