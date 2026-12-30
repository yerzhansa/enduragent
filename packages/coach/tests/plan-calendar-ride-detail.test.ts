import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { IntervalsClient } from "intervals-icu-api";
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
import { createPlanMirrorCalendarAdapter } from "../src/planning-calendar.js";
import { DATA_BEFORE_DEFINITION_FIT, lapFloodFit } from "./helpers/fit-file.js";
import { RIDE_FILE_SUMMARY } from "./helpers/intervals-activity-record.js";
import { NO_PLAN_CHANGES } from "./helpers/no-plan-changes.js";

const MONDAY = 19980112;
const TODAY = 19980114;
const PLAN_ID = `${"0".repeat(25)}P`;
const CONTROLLED_EFFORT = `${"0".repeat(24)}11`;
const NO_CONTENT = `${"0".repeat(24)}12`;
const FTP_TEST = `${"0".repeat(24)}13`;
const MEASURED = `${"0".repeat(24)}14`;
const RIDE = "a".repeat(64);
const OTHER_RIDE = "b".repeat(64);
const START_S = Date.parse("1998-01-14T06:40:00Z") / 1_000;
const PROVIDER_ID = "i199801";
const NO_ARCHIVE = {
  writeSnapshot: () => Promise.reject(new Error("No archive is used by these ride tests.")),
};

interface Part {
  readonly seconds: number;
  readonly watts: number | null;
  readonly bpm?: number;
}

interface FileLaps {
  readonly providerActivityId?: string;
  readonly startS?: number;
  readonly position?: boolean;
}

interface IntervalsRecord {
  readonly averageWatts?: number | null;
  readonly startS?: number;
  readonly sessionKey?: string;
  readonly source?: string;
  readonly icu?: Readonly<Record<string, unknown>>;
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

const MEASURED_CONTENT = {
  version: 1,
  zone: "sweet-spot",
  load: 70,
  why: "sustained-power",
  blocks: [
    {
      kind: "step",
      step: { part: "warm-up", seconds: 900, target: { kind: "ramp", from: 50, to: 70 } },
    },
    {
      kind: "repeat",
      times: 3,
      steps: [
        { part: "interval", seconds: 600, target: { kind: "range", low: 88, high: 94 } },
        { part: "recovery", seconds: 300, target: { kind: "steady", percent: 50 } },
      ],
    },
    {
      kind: "step",
      step: { part: "cool-down", seconds: 300, target: { kind: "steady", percent: 45 } },
    },
  ],
};

const DEVICE_LAPS = [900, 600, 300, 600, 300, 600, 600];
const GENERATED_LAPS = [967, 532, 301, 599, 301, 599, 601];
const SYNTHETIC_POSITION = { lat: -46.000173, lon: -126.999871 };

function isoOf(epochS: number): string {
  return new Date(epochS * 1_000).toISOString().replace(".000Z", "Z");
}

function tcxFile(startS: number, laps: readonly number[], position: boolean): string {
  let at = startS;
  const point = position
    ? `<Position><LatitudeDegrees>${SYNTHETIC_POSITION.lat}</LatitudeDegrees><LongitudeDegrees>${SYNTHETIC_POSITION.lon}</LongitudeDegrees></Position>`
    : "";
  const body = laps
    .map((seconds) => {
      const lap = `<Lap StartTime="${isoOf(at)}"><TotalTimeSeconds>${seconds}</TotalTimeSeconds><DistanceMeters>0</DistanceMeters><Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod><Track><Trackpoint><Time>${isoOf(at)}</Time>${point}</Trackpoint></Track></Lap>`;
      at += seconds;
      return lap;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="Biking"><Id>${isoOf(startS)}</Id>${body}</Activity></Activities></TrainingCenterDatabase>`;
}

type FileAnswer = () => Promise<Response>;

function fakeIntervals() {
  const files = new Map<string, FileAnswer>();
  const requests: string[] = [];
  const client = new IntervalsClient({
    apiKey: "synthetic-key",
    athleteId: "i1998",
    retry: { maxAttempts: 1 },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      requests.push(`${request.method} ${path}`);
      const found = /^\/api\/v1\/activity\/([^/]+)\/file$/u.exec(path);
      if (request.method !== "GET" || found === null) {
        throw new TypeError(`Unexpected intervals.icu request ${request.method} ${path}`);
      }
      const answer = files.get(decodeURIComponent(found[1] ?? ""));
      return answer === undefined ? new Response("", { status: 404 }) : answer();
    },
  });
  return { client, files, requests };
}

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
  const warned = vi.fn();
  const clock = { nowMs: 884_764_800_000 };
  const intervals = fakeIntervals();
  const operations = createPlanCalendarOperations({
    store,
    calendar: {
      mirror: createMemoryPlanCalendar().mirror,
      rideFile: createPlanMirrorCalendarAdapter(() => intervals.client, NO_ARCHIVE).rideFile,
    },
    identity: {
      deviceId: async () => "detail-test-device",
      newUlid: () => String(++sequence).padStart(26, "0"),
      hlcStamp: () => ({ physicalMs: 884_764_800_000, counter: ++sequence }),
    },
    changes: NO_PLAN_CHANGES,
    todayDateKey: () => TODAY,
    now: () => clock.nowMs,
    calendarConnected: () => true,
    dateKeyOfMs: () => TODAY,
    changed,
    drainIdle: async () => undefined,
    logger: { warn: warned },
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
      workout(MEASURED, TODAY - 1, 3_900, canonicalJson({ content: MEASURED_CONTENT })),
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
    { averageWatts = 171, startS = START_S, sessionKey = RIDE, source, icu }: IntervalsRecord = {},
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
            ...(averageWatts === null ? {} : { icu_average_watts: averageWatts }),
            ...(source === undefined ? {} : { source }),
            average_heartrate: 140,
            start_date_local: "1998-01-14T07:40:00",
            type: "Ride",
            ...icu,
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
    {
      fromIntervals = true,
      sessionKey = RIDE,
      providerActivityId = PROVIDER_ID,
      recordIndex = 0,
      source,
    }: {
      fromIntervals?: boolean;
      sessionKey?: string;
      providerActivityId?: string;
      recordIndex?: number;
      source?: string;
    } = {},
  ) => {
    const seconds = parts.reduce((sum, part) => sum + part.seconds, 0);
    await store.run(
      "INSERT INTO workout (workout_key, start_utc, tz_offset_s, name, dedup_cluster_id) VALUES (?, ?, 3600, NULL, ?)",
      [sessionKey, START_S, sessionKey],
    );
    await store.run(
      `INSERT INTO session (session_key, workout_key, session_seq, sport, sub_sport, start_utc, tz_offset_s,
        local_date_key, moving_s, distance_m, is_transition, summary_json)
       VALUES (?, ?, 0, 'cycling', 'road', ?, 3600, ?, ?, 24100, 0, ?)`,
      [sessionKey, sessionKey, START_S, TODAY, seconds, RIDE_FILE_SUMMARY],
    );
    if (fromIntervals)
      await intervalsRecord(providerActivityId, recordIndex, {
        averageWatts,
        sessionKey,
        source,
        icu: summary,
      });
  };
  const lapsSource = async ({
    candidateId,
    rank,
    bulkFit = false,
  }: {
    readonly candidateId: string;
    readonly rank: number;
    readonly bulkFit?: boolean;
  }) => {
    await store.run(
      "INSERT INTO ingest_cluster_state (cluster_id, workout_key, topology_signature_json, cluster_report_json) VALUES (?, ?, '{}', ?)",
      [
        `cluster-${RIDE}`,
        RIDE,
        JSON.stringify({
          canonical_sources: [
            { concern: "0:lap[]", candidate_id: candidateId, rank },
            { concern: "0:session.sport", candidate_id: candidateId, rank },
          ],
        }),
      ],
    );
    if (!bulkFit) return;
    await store.run(
      "INSERT INTO source_artifact(artifact_key,source,lane,external_id,artifact_kind,archive_address,archive_rel_path,archive_epoch_s) VALUES(?,?,?,?,?,?,?,?)",
      [
        "8".repeat(64),
        "intervals-icu",
        "bulk-fit",
        PROVIDER_ID,
        "raw_file",
        candidateId.slice(4, 68),
        `1998/${candidateId.slice(4, 68)}.fit`,
        START_S,
      ],
    );
  };
  const fileLaps = (
    seconds: readonly number[],
    { providerActivityId = PROVIDER_ID, startS = START_S, position = false }: FileLaps = {},
  ) => {
    const text = tcxFile(startS, seconds, position);
    intervals.files.set(
      providerActivityId,
      async () =>
        new Response(text, { status: 200, headers: { "content-type": "application/xml" } }),
    );
    return text;
  };
  const storedLaps = async (seconds: readonly number[]) => {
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
    activityId = RIDE,
  ) =>
    matches.observe({
      id: `${"0".repeat(24)}${activityId === RIDE ? "M1" : "M2"}`,
      planId: PLAN_ID,
      planWorkoutId,
      activityId,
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
  const confirm = async (planWorkoutId: string) =>
    PlanCalendarRpcResultSchema.parse(
      await operations["plan.calendar"]({
        action: "decide-ride",
        planId: PLAN_ID,
        activityId: RIDE,
        expected: { kind: "suggested", planWorkoutId },
        decision: { kind: "confirm", planWorkoutId },
      }),
    );
  const detail = async (activityId = RIDE, open = true) => {
    const read = PlanCalendarRpcResultSchema.parse(
      await operations["plan.calendar"]({ action: "ride-plan-detail", activityId, open }),
    );
    if (read.status !== "ride-plan-detail") throw new Error("Expected a ride plan detail");
    return read.detail;
  };
  const rides = async () => {
    const read = PlanCalendarRpcResultSchema.parse(
      await operations["plan.calendar"]({
        action: "rides",
        startDateKey: TODAY,
        endDateKey: TODAY,
      }),
    );
    if (read.status !== "rides") throw new Error("Expected rides");
    return read.rides;
  };
  const stepsNow = async (activityId = RIDE, open = true) => {
    const read = await detail(activityId, open);
    if (read.kind !== "steps") throw new Error("Expected steps");
    return read;
  };
  const stepsOf = (activityId = RIDE) =>
    vi.waitFor(
      async () => {
        const read = await stepsNow(activityId, false);
        if (read.alignedBy.kind === "time" && read.alignedBy.reason === "reading") {
          throw new Error("The laps are still being read");
        }
        return read;
      },
      { timeout: 30_000 },
    );
  const lapsRead = (activityId = RIDE) =>
    vi.waitFor(
      async () => {
        const row = await store.get("SELECT read_at_ms FROM ride_file_read WHERE activity_id=?", [
          activityId,
        ]);
        if (row === undefined) throw new Error("The laps are not stored yet");
        return row;
      },
      { timeout: 30_000 },
    );
  return {
    store,
    clock,
    ride,
    intervalsRecord,
    intervals,
    lapsSource,
    fileLaps,
    laps: async (seconds: readonly number[]) => {
      fileLaps(seconds);
    },
    storedLaps,
    fileStreams,
    intervalsStreams,
    match,
    matches,
    rematch,
    confirm,
    detail,
    rides,
    stepsNow,
    stepsOf,
    lapsRead,
    changed,
    warned,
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
        powerReadingsMissing: false,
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
        powerReadingsMissing: false,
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
    expect(read.alignedBy.reason).toBe("no-file");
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

  it("links a ride with two intervals.icu activities to the one its comparison reads", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.intervalsRecord("i1998", 1);
    test.fileLaps(AS_PLANNED.map((part) => part.seconds));
    test.fileLaps([2_700], { providerActivityId: "i1998" });
    await test.match(CONTROLLED_EFFORT, "confirmed", PROVIDER_ID);

    const read = await test.stepsOf();
    const [ride] = await test.rides();

    expect(read.alignedBy.kind).toBe("laps");
    expect(test.intervals.requests).toEqual([`GET /api/v1/activity/${PROVIDER_ID}/file`]);
    expect(ride?.intervalsActivityId).toBe(PROVIDER_ID);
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

  it("reports no laps when a lap in the athlete's own imported file has no start time", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, {}, 171, { fromIntervals: false });
    await test.storedLaps(AS_PLANNED.map((part) => part.seconds));
    await test.store.run("UPDATE lap SET start_utc=NULL WHERE lap_seq=3");
    await test.fileStreams(AS_PLANNED);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsNow();

    expect(read.alignedBy).toMatchObject({ kind: "time", reason: "no-laps" });
    expect(read.lapsReadAtMs).toBeNull();
    expect(test.intervals.requests).toEqual([]);
  });

  it("returns only the whole ride when there is no stream and no lap", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    expect(read.alignedBy).toEqual({
      kind: "time",
      reason: "no-file",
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
    expect(await test.detail()).toEqual({ kind: "not-confirmed" });
    expect(test.intervals.requests).toEqual([]);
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
    expect(test.intervals.requests).toEqual([]);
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
      powerReadingsMissing: false,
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
      powerReadingsMissing: false,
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

async function tableContents(store: {
  all: (sql: string) => Promise<readonly Record<string, unknown>[]>;
}) {
  const tables = await store.all(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  const contents = new Map<string, string>();
  for (const { name } of tables) {
    if (typeof name !== "string") continue;
    const rows = await store.all(`SELECT * FROM "${name}"`);
    contents.set(
      name,
      JSON.stringify(rows, (_, value: unknown) =>
        value instanceof Uint8Array ? Buffer.from(value).toString("latin1") : value,
      ),
    );
  }
  return contents;
}

const MEASURED_PARTS: readonly Part[] = [
  { seconds: 900, watts: 150, bpm: 120 },
  { seconds: 600, watts: 228, bpm: 150 },
  { seconds: 300, watts: 125, bpm: 130 },
  { seconds: 600, watts: 229, bpm: 152 },
  { seconds: 300, watts: 124, bpm: 131 },
  { seconds: 600, watts: 230, bpm: 154 },
  { seconds: 600, watts: 118, bpm: 125 },
];

describe("plan.calendar ride-plan-detail laps from the ride's original file", () => {
  it("lines the device laps up with the plan and never counts intervals.icu's generated laps", async () => {
    const test = await harness();
    await test.ride(MEASURED_PARTS, { icu_ftp: 250 });
    await test.storedLaps(GENERATED_LAPS);
    test.fileLaps(DEVICE_LAPS);
    await test.fileStreams(MEASURED_PARTS);
    await test.match(MEASURED, "confirmed");

    const read = await test.stepsOf();

    if (read.alignedBy.kind !== "laps") throw new Error("Expected laps");
    expect(
      read.alignedBy.slots.map(({ firstStep, lastStep, plannedS, done }) => [
        firstStep,
        lastStep,
        plannedS,
        done.kind === "done" ? [done.seconds, done.length.kind] : null,
      ]),
    ).toEqual([
      [0, 0, 900, [900, "as-planned"]],
      [1, 1, 600, [600, "as-planned"]],
      [2, 2, 300, [300, "as-planned"]],
      [3, 3, 600, [600, "as-planned"]],
      [4, 4, 300, [300, "as-planned"]],
      [5, 5, 600, [600, "as-planned"]],
      [6, 7, 600, [600, "as-planned"]],
    ]);
    expect(test.intervals.requests).toEqual([`GET /api/v1/activity/${PROVIDER_ID}/file`]);
  });

  it("answers reading while the file downloads, and the laps on the next read", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.fileStreams(AS_PLANNED);
    await test.match(CONTROLLED_EFFORT, "confirmed");
    const text = tcxFile(
      START_S,
      AS_PLANNED.map((part) => part.seconds),
      false,
    );
    const pending: { answer?: (response: Response) => void } = {};
    test.intervals.files.set(
      PROVIDER_ID,
      () =>
        new Promise<Response>((resolve) => {
          pending.answer = resolve;
        }),
    );

    const first = await test.stepsNow();
    await vi.waitFor(() => {
      if (pending.answer === undefined) throw new Error("The file was not asked for yet");
    });
    const second = await test.stepsNow();
    pending.answer?.(new Response(text, { status: 200 }));
    await test.lapsRead();
    const third = await test.stepsNow();

    expect(first.alignedBy).toMatchObject({ kind: "time", reason: "reading" });
    expect(second.alignedBy).toMatchObject({ kind: "time", reason: "reading" });
    expect(first.lapsReadAtMs).toBeNull();
    expect(first.whole).toEqual(third.whole);
    expect(third.alignedBy.kind).toBe("laps");
    expect(third.lapsReadAtMs).toBe(884_764_800_000);
    expect(test.intervals.requests).toEqual([`GET /api/v1/activity/${PROVIDER_ID}/file`]);
  });

  it("answers failed when the download fails, and tries again on the next open", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.match(CONTROLLED_EFFORT, "confirmed");
    const text = tcxFile(
      START_S,
      AS_PLANNED.map((part) => part.seconds),
      false,
    );
    let calls = 0;
    test.intervals.files.set(PROVIDER_ID, async () => {
      calls += 1;
      return calls === 1 ? new Response("", { status: 503 }) : new Response(text);
    });

    const first = await test.stepsNow();
    const failed = await test.stepsOf();
    test.clock.nowMs += 60_000;
    const retrying = await test.stepsNow();
    await test.lapsRead();
    const retried = await test.stepsNow();

    expect(first.alignedBy).toMatchObject({ kind: "time", reason: "reading" });
    expect(failed.alignedBy).toMatchObject({ kind: "time", reason: "failed" });
    expect(failed.lapsReadAtMs).toBeNull();
    expect(retrying.alignedBy).toMatchObject({ kind: "time", reason: "reading" });
    expect(retried.alignedBy.kind).toBe("laps");
    expect(test.intervals.requests).toEqual([
      `GET /api/v1/activity/${PROVIDER_ID}/file`,
      `GET /api/v1/activity/${PROVIDER_ID}/file`,
    ]);
  });

  it("answers reading on the open that retries a failed read, and on every open while it runs", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.match(CONTROLLED_EFFORT, "confirmed");
    const text = tcxFile(
      START_S,
      AS_PLANNED.map((part) => part.seconds),
      false,
    );
    const retry: { answer?: (response: Response) => void } = {};
    let calls = 0;
    test.intervals.files.set(PROVIDER_ID, () => {
      calls += 1;
      if (calls === 1) return Promise.resolve(new Response("", { status: 503 }));
      return new Promise<Response>((resolve) => {
        retry.answer = resolve;
      });
    });

    await test.stepsOf();
    test.clock.nowMs += 1_000;
    const soonAfter = await test.stepsNow();
    const getsSoonAfter = test.intervals.requests.length;
    test.clock.nowMs += 10_000;
    const retrying = await test.stepsNow();
    await vi.waitFor(() => {
      if (retry.answer === undefined) throw new Error("The retry has not asked for the file yet");
    });
    test.clock.nowMs += 60_000;
    const whileRetrying = await test.stepsNow();
    retry.answer?.(new Response(text, { status: 200 }));
    await test.lapsRead();

    expect(soonAfter.alignedBy).toMatchObject({ kind: "time", reason: "failed" });
    expect(getsSoonAfter).toBe(1);
    expect(retrying.alignedBy).toMatchObject({ kind: "time", reason: "reading" });
    expect(whileRetrying.alignedBy).toMatchObject({ kind: "time", reason: "reading" });
    expect((await test.stepsNow()).alignedBy.kind).toBe("laps");
    expect(test.intervals.requests).toHaveLength(2);
  });

  it("lets a poll that runs while the laps are read stop at a failed read, with one download", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.match(CONTROLLED_EFFORT, "confirmed");
    test.intervals.files.set(PROVIDER_ID, async () => new Response("", { status: 503 }));

    const reasons: string[] = [];
    for (let poll = 0; poll < 20; poll += 1) {
      const read = await test.stepsNow();
      const reason = read.alignedBy.kind === "time" ? read.alignedBy.reason : "laps";
      reasons.push(reason);
      if (reason !== "reading") break;
      await vi.waitFor(() => {
        if (test.intervals.requests.length === 0) throw new Error("The file was not asked for yet");
      });
      test.clock.nowMs += 1_500;
    }

    expect(reasons.at(-1)).toBe("failed");
    expect(reasons.length).toBeLessThan(20);
    expect(test.intervals.requests).toEqual([`GET /api/v1/activity/${PROVIDER_ID}/file`]);
  });

  it("answers failed to a poll long after a failed read without downloading again, and reads again on the next open", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.match(CONTROLLED_EFFORT, "confirmed");
    test.intervals.files.set(PROVIDER_ID, async () => new Response("", { status: 503 }));

    await test.stepsNow();
    await test.stepsOf();
    test.clock.nowMs += 60_000;
    const polled = await test.stepsNow(RIDE, false);
    const getsAfterPoll = test.intervals.requests.length;
    const opened = await test.stepsNow(RIDE, true);

    expect(polled.alignedBy).toMatchObject({ kind: "time", reason: "failed" });
    expect(getsAfterPoll).toBe(1);
    expect(opened.alignedBy).toMatchObject({ kind: "time", reason: "reading" });
    await vi.waitFor(() => {
      expect(test.intervals.requests).toHaveLength(2);
    });
  });

  it("answers one-lap when the file has one lap for the whole ride", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    test.fileLaps([2_700]);
    await test.fileStreams(AS_PLANNED);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    expect(read.alignedBy).toMatchObject({ kind: "time", reason: "one-lap" });
    expect(read.lapsReadAtMs).toBe(884_764_800_000);
    expect(read.whole.length).toEqual({ kind: "as-planned" });
  });

  it("says intervals.icu has no original file for a ride, and never asks again", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.storedLaps(AS_PLANNED.map((part) => part.seconds));
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();
    await test.stepsNow();
    await test.stepsNow();

    expect(read.alignedBy).toMatchObject({ kind: "time", reason: "no-file" });
    expect(read.lapsReadAtMs).toBe(884_764_800_000);
    expect(await test.store.all("SELECT * FROM ride_file_read")).toEqual([
      { activity_id: RIDE, read_at_ms: 884_764_800_000, outcome: "no-file", fields_kept: 1 },
    ]);
    expect(test.intervals.requests).toEqual([`GET /api/v1/activity/${PROVIDER_ID}/file`]);
  });

  it("knows a ride typed into intervals.icu has no file, from the first open, without asking for one", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 }, 171, { source: "MANUAL" });
    await test.intervalsStreams(AS_PLANNED);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const opened = await test.stepsNow(RIDE, true);
    const polled = await test.stepsNow(RIDE, false);

    expect(opened.alignedBy).toMatchObject({ kind: "time", reason: "no-file" });
    expect(opened.lapsReadAtMs).toBeNull();
    expect(polled).toEqual(opened);
    expect(await test.store.all("SELECT * FROM ride_file_read")).toEqual([]);
    expect(test.intervals.requests).toEqual([]);
  });

  it("finds no laps in an original GPX file, keeps that apart from no file, and never asks again", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.match(CONTROLLED_EFFORT, "confirmed");
    const gpx = readFileSync(
      new URL("../../kernel-node/tests/fixtures/ingest/fallback-cycling.gpx", import.meta.url),
    );
    test.intervals.files.set(PROVIDER_ID, async () => new Response(gpx, { status: 200 }));

    const read = await test.stepsOf();
    await test.stepsNow();

    expect(read.alignedBy).toMatchObject({ kind: "time", reason: "no-laps" });
    expect(read.lapsReadAtMs).toBe(884_764_800_000);
    expect(await test.store.all("SELECT * FROM ride_file_read")).toEqual([
      { activity_id: RIDE, read_at_ms: 884_764_800_000, outcome: "file", fields_kept: 1 },
    ]);
    expect(await test.store.all("SELECT * FROM ride_file_lap")).toEqual([]);
    expect(test.intervals.requests).toEqual([`GET /api/v1/activity/${PROVIDER_ID}/file`]);
  });

  it("keeps a file whose laps can't be stored as a file with no laps, and never asks again", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.match(CONTROLLED_EFFORT, "confirmed");
    test.fileLaps([40_000_000]);

    const read = await test.stepsOf();
    test.clock.nowMs += 60_000;
    await test.stepsNow();
    test.clock.nowMs += 60_000;
    await test.stepsNow();

    expect(read.alignedBy).toMatchObject({ kind: "time", reason: "no-laps" });
    expect(await test.store.all("SELECT * FROM ride_file_read")).toEqual([
      { activity_id: RIDE, read_at_ms: 884_764_800_000, outcome: "file", fields_kept: 1 },
    ]);
    expect(await test.store.all("SELECT * FROM ride_file_lap")).toEqual([]);
    expect(test.intervals.requests).toEqual([`GET /api/v1/activity/${PROVIDER_ID}/file`]);
  });

  it("keeps a file it recognises but can't read as a file with no laps, and never asks again", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.match(CONTROLLED_EFFORT, "confirmed");
    const text = tcxFile(START_S, [2_700], false);
    test.intervals.files.set(
      PROVIDER_ID,
      async () =>
        new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new TextEncoder().encode(text)]), {
          status: 200,
        }),
    );

    const read = await test.stepsOf();
    test.clock.nowMs += 60_000;
    const reopened = await test.stepsNow();

    expect(read.alignedBy).toMatchObject({ kind: "time", reason: "no-laps" });
    expect(reopened.alignedBy).toMatchObject({ kind: "time", reason: "no-laps" });
    expect(await test.store.all("SELECT * FROM ride_file_read")).toEqual([
      { activity_id: RIDE, read_at_ms: 884_764_800_000, outcome: "file", fields_kept: 1 },
    ]);
    expect(test.intervals.requests).toEqual([`GET /api/v1/activity/${PROVIDER_ID}/file`]);
  });

  it("stops downloading a file once it passes 128 MiB, and keeps it as a file with no laps", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.match(CONTROLLED_EFFORT, "confirmed");
    const cap = 128 * 1_048_576;
    const chunk = new Uint8Array(1_048_576).fill(0x20);
    const sent = { bytes: 0, cancelled: false };
    test.intervals.files.set(
      PROVIDER_ID,
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              if (sent.bytes >= cap + 8 * chunk.byteLength) {
                controller.close();
                return;
              }
              sent.bytes += chunk.byteLength;
              controller.enqueue(chunk);
            },
            cancel() {
              sent.cancelled = true;
            },
          }),
          { status: 200 },
        ),
    );

    await test.stepsNow();
    await test.lapsRead();
    const read = await test.stepsNow();

    expect(read.alignedBy).toMatchObject({ kind: "time", reason: "no-laps" });
    expect(sent.cancelled).toBe(true);
    expect(sent.bytes).toBeLessThanOrEqual(cap + 4 * chunk.byteLength);
    expect(await test.store.all("SELECT * FROM ride_file_read")).toEqual([
      { activity_id: RIDE, read_at_ms: 884_764_800_000, outcome: "file", fields_kept: 1 },
    ]);
    expect(test.intervals.requests).toEqual([`GET /api/v1/activity/${PROVIDER_ID}/file`]);
  });

  it(
    "keeps a crafted FIT that runs its reader out of memory or time as a file with no laps, stays up, and never asks again",
    { timeout: 60_000 },
    async () => {
      const test = await harness();
      await test.ride(AS_PLANNED, { icu_ftp: 250 });
      await test.match(CONTROLLED_EFFORT, "confirmed");
      const crafted = gzipSync(lapFloodFit(20_000_000));
      test.intervals.files.set(PROVIDER_ID, async () => new Response(crafted, { status: 200 }));
      let longestTickMs = 0;
      let lastTick = performance.now();
      const ticker = setInterval(() => {
        const now = performance.now();
        longestTickMs = Math.max(longestTickMs, now - lastTick);
        lastTick = now;
      }, 10);
      onTestFinished(() => clearInterval(ticker));

      const first = await test.stepsNow();
      const read = await test.stepsOf();
      test.clock.nowMs += 60_000;
      const reopened = await test.stepsNow();

      expect(crafted.byteLength).toBeLessThan(64 * 1_024);
      expect(first.alignedBy).toMatchObject({ kind: "time", reason: "reading" });
      expect(read.alignedBy).toMatchObject({ kind: "time", reason: "no-laps" });
      expect(reopened.alignedBy).toMatchObject({ kind: "time", reason: "no-laps" });
      expect(longestTickMs).toBeLessThan(500);
      expect(await test.store.all("SELECT * FROM ride_file_read")).toEqual([
        { activity_id: RIDE, read_at_ms: 884_764_800_000, outcome: "file", fields_kept: 1 },
      ]);
      expect(test.warned).toHaveBeenCalledWith(
        expect.stringMatching(/^ride_file_parse_(?:out_of_memory|timed_out)$/u),
      );
      expect(test.intervals.requests).toEqual([`GET /api/v1/activity/${PROVIDER_ID}/file`]);
    },
  );

  it("reads a FIT file its reader throws on again on the next open, and keeps nothing", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.match(CONTROLLED_EFFORT, "confirmed");
    test.intervals.files.set(
      PROVIDER_ID,
      async () => new Response(DATA_BEFORE_DEFINITION_FIT, { status: 200 }),
    );

    const failed = await test.stepsOf();
    test.clock.nowMs += 60_000;
    const retrying = await test.stepsNow();
    const failedAgain = await test.stepsOf();

    expect(failed.alignedBy).toMatchObject({ kind: "time", reason: "failed" });
    expect(retrying.alignedBy).toMatchObject({ kind: "time", reason: "reading" });
    expect(failedAgain.alignedBy).toMatchObject({ kind: "time", reason: "failed" });
    expect(await test.store.all("SELECT * FROM ride_file_read")).toEqual([]);
    expect(test.intervals.requests).toEqual([
      `GET /api/v1/activity/${PROVIDER_ID}/file`,
      `GET /api/v1/activity/${PROVIDER_ID}/file`,
    ]);
  });

  it.each([
    { status: 503, reason: "failed" },
    { status: 404, reason: "no-file" },
  ])(
    "stops reading the body of a $status answer at once, and answers $reason",
    async ({ status, reason }) => {
      const test = await harness();
      await test.ride(AS_PLANNED, { icu_ftp: 250 });
      await test.match(CONTROLLED_EFFORT, "confirmed");
      const chunk = new Uint8Array(1_048_576).fill(0x20);
      const sent = { bytes: 0, cancelled: false };
      test.intervals.files.set(
        PROVIDER_ID,
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              pull(controller) {
                if (sent.bytes >= 256 * chunk.byteLength) {
                  controller.close();
                  return;
                }
                sent.bytes += chunk.byteLength;
                controller.enqueue(chunk);
              },
              cancel() {
                sent.cancelled = true;
              },
            }),
            { status },
          ),
      );

      const read = await test.stepsOf();

      expect(read.alignedBy).toMatchObject({ kind: "time", reason });
      expect(sent.cancelled).toBe(true);
      expect(sent.bytes).toBeLessThanOrEqual(4 * chunk.byteLength);
      expect(test.intervals.requests).toEqual([`GET /api/v1/activity/${PROVIDER_ID}/file`]);
    },
  );

  it("reads the file again on a later open when intervals.icu answered with something that isn't a ride file", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.match(CONTROLLED_EFFORT, "confirmed");
    const text = tcxFile(
      START_S,
      AS_PLANNED.map((part) => part.seconds),
      false,
    );
    let calls = 0;
    test.intervals.files.set(PROVIDER_ID, async () => {
      calls += 1;
      return calls === 1
        ? new Response("<html><body>Sign in to this network</body></html>", { status: 200 })
        : new Response(text, { status: 200 });
    });

    const failed = await test.stepsOf();
    test.clock.nowMs += 60_000;
    await test.stepsNow();
    await test.lapsRead();
    const retried = await test.stepsNow();

    expect(failed.alignedBy).toMatchObject({ kind: "time", reason: "failed" });
    expect(failed.lapsReadAtMs).toBeNull();
    expect(retried.alignedBy.kind).toBe("laps");
    expect(test.intervals.requests).toEqual([
      `GET /api/v1/activity/${PROVIDER_ID}/file`,
      `GET /api/v1/activity/${PROVIDER_ID}/file`,
    ]);
  });

  it("downloads each confirmed ride's file once, and none before the match is confirmed", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.ride(FTP_TEST_RIDE, { icu_ftp: 250 }, 171, {
      sessionKey: OTHER_RIDE,
      providerActivityId: "i199802",
      recordIndex: 2,
    });
    test.fileLaps(AS_PLANNED.map((part) => part.seconds));
    test.fileLaps(
      FTP_TEST_RIDE.map((part) => part.seconds),
      { providerActivityId: "i199802" },
    );
    await test.match(CONTROLLED_EFFORT, "suggested");

    await test.detail();
    await test.detail();
    const before = [...test.intervals.requests];
    expect(await test.confirm(CONTROLLED_EFFORT)).toMatchObject({ status: "ride" });
    const confirmed = await test.stepsOf();
    await test.stepsNow();
    await test.stepsNow();
    await test.match(FTP_TEST, "confirmed", "i199802", OTHER_RIDE);
    const other = await test.stepsOf(OTHER_RIDE);
    await test.stepsNow(OTHER_RIDE);
    await test.stepsNow();

    expect(before).toEqual([]);
    expect(confirmed.alignedBy.kind).toBe("laps");
    expect(other.alignedBy.kind).toBe("laps");
    expect(test.intervals.requests).toEqual([
      `GET /api/v1/activity/${PROVIDER_ID}/file`,
      "GET /api/v1/activity/i199802/file",
    ]);
  });

  it("lines up a ride imported from the athlete's own file with its laps, without asking intervals.icu", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, {}, 171, { fromIntervals: false });
    await test.storedLaps(AS_PLANNED.map((part) => part.seconds));
    await test.fileStreams(AS_PLANNED);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsNow();

    expect(read.alignedBy.kind).toBe("laps");
    expect(read.lapsReadAtMs).toBeNull();
    expect(test.intervals.requests).toEqual([]);
  });

  it("lines a ride up with the laps of the athlete's own FIT file, without downloading, when intervals.icu also has it", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.storedLaps(AS_PLANNED.map((part) => part.seconds));
    await test.lapsSource({ candidateId: `fit:${"9".repeat(64)}:0:0`, rank: 400 });
    test.fileLaps([2_700]);
    await test.fileStreams(AS_PLANNED);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsNow();

    expect(read.alignedBy.kind).toBe("laps");
    expect(read.lapsReadAtMs).toBeNull();
    expect(test.intervals.requests).toEqual([]);
  });

  it("downloads the original file when the stored laps came from intervals.icu's generated FIT file", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.storedLaps(AS_PLANNED.map((part) => part.seconds));
    await test.lapsSource({ candidateId: `fit:${"9".repeat(64)}:0:0`, rank: 400, bulkFit: true });
    test.fileLaps([2_700]);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    expect(read.alignedBy).toMatchObject({ kind: "time", reason: "one-lap" });
    expect(test.intervals.requests).toEqual([`GET /api/v1/activity/${PROVIDER_ID}/file`]);
  });

  it("downloads the original file when the athlete's own file is a TCX, which ranks below intervals.icu", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.storedLaps(AS_PLANNED.map((part) => part.seconds));
    await test.lapsSource({ candidateId: `tcx:${"9".repeat(64)}:0:0`, rank: 200 });
    test.fileLaps([2_700]);
    await test.match(CONTROLLED_EFFORT, "confirmed");

    const read = await test.stepsOf();

    expect(read.alignedBy).toMatchObject({ kind: "time", reason: "one-lap" });
    expect(test.intervals.requests).toEqual([`GET /api/v1/activity/${PROVIDER_ID}/file`]);
  });

  it("keeps each lap's times and recorded fields, and nothing else from the file", async () => {
    const test = await harness();
    await test.ride(AS_PLANNED, { icu_ftp: 250 });
    await test.match(CONTROLLED_EFFORT, "confirmed");
    const text = test.fileLaps(
      AS_PLANNED.map((part) => part.seconds),
      { position: true },
    );
    const before = await tableContents(test.store);

    await test.stepsOf();
    const after = await tableContents(test.store);

    const columns = async (table: string) =>
      (await test.store.all(`PRAGMA table_info(${table})`)).map((column) => column.name);
    expect(await columns("ride_file_read")).toEqual([
      "activity_id",
      "read_at_ms",
      "outcome",
      "fields_kept",
    ]);
    expect(await columns("ride_file_lap")).toEqual([
      "activity_id",
      "lap_seq",
      "start_utc",
      "elapsed_s",
      "timer_s",
      "fields_json",
    ]);
    expect([...after.keys()].filter((table) => after.get(table) !== before.get(table))).toEqual([
      "ride_file_lap",
      "ride_file_read",
    ]);
    expect(await test.store.all("SELECT * FROM ride_file_read")).toEqual([
      { activity_id: RIDE, read_at_ms: 884_764_800_000, outcome: "file", fields_kept: 1 },
    ]);
    let at = START_S;
    expect(await test.store.all("SELECT * FROM ride_file_lap ORDER BY lap_seq")).toEqual(
      AS_PLANNED.map((part, index) => {
        const lap = {
          activity_id: RIDE,
          lap_seq: index,
          start_utc: at,
          elapsed_s: part.seconds,
          timer_s: part.seconds,
          fields_json: "{}",
        };
        at += part.seconds;
        return lap;
      }),
    );
    const stored = [...after.values()].join("\n");
    expect(text).toContain(String(SYNTHETIC_POSITION.lat));
    expect(stored).not.toContain(String(SYNTHETIC_POSITION.lat));
    expect(stored).not.toContain(String(SYNTHETIC_POSITION.lon));
    expect(stored).not.toContain("TrainingCenterDatabase");
  });
});
