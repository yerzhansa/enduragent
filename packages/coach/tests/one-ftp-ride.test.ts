import { describe, expect, it } from "vitest";
import { canonicalJson } from "@enduragent/kernel/archive";
import { encodeStream } from "@enduragent/kernel/ingest";
import {
  addCivilDays,
  createPlanRepository,
  createPlanWorkoutMatchRepository,
  createRideFileLapRepository,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import type { PlanCalendarFtpRead, PlanWorkoutContent } from "@enduragent/coach-contract";
import type { RideFilePort } from "../src/ride-file-icu.js";
import { ftpHarness, msOf, seedRide, type FtpHarness } from "./one-ftp-harness.js";

type Store = FtpHarness["store"];

const TODAY = 19980819;
const PLAN_ID = `${"0".repeat(25)}P`;
const PLAN_START = 19980803;

const THRESHOLD_4X8: PlanWorkoutContent = {
  version: 1,
  zone: "sweet-spot",
  load: 104,
  why: "sustained-power",
  blocks: [
    {
      kind: "step",
      step: { part: "warm-up", seconds: 1_200, target: { kind: "ramp", from: 55, to: 75 } },
    },
    {
      kind: "repeat",
      times: 4,
      steps: [
        { part: "interval", seconds: 480, target: { kind: "range", low: 94, high: 99 } },
        { part: "recovery", seconds: 240, target: { kind: "steady", percent: 50 } },
      ],
    },
    {
      kind: "step",
      step: { part: "cool-down", seconds: 720, target: { kind: "steady", percent: 45 } },
    },
  ],
};

const FTP_TEST: PlanWorkoutContent = {
  version: 1,
  zone: "ftp-test",
  load: 80,
  why: "set-ftp",
  blocks: [
    {
      kind: "step",
      step: { part: "warm-up", seconds: 900, target: { kind: "ramp", from: 50, to: 70 } },
    },
    {
      kind: "repeat",
      times: 2,
      steps: [
        { part: "interval", seconds: 60, target: { kind: "steady", percent: 110 } },
        { part: "recovery", seconds: 120, target: { kind: "steady", percent: 50 } },
      ],
    },
    { kind: "step", step: { part: "main", seconds: 1_200, target: { kind: "max" } } },
    {
      kind: "step",
      step: { part: "cool-down", seconds: 600, target: { kind: "steady", percent: 45 } },
    },
  ],
};

const FTP_TEST_NO_ALL_OUT: PlanWorkoutContent = {
  version: 1,
  zone: "ftp-test",
  load: 80,
  why: "set-ftp",
  blocks: [
    {
      kind: "step",
      step: { part: "warm-up", seconds: 900, target: { kind: "ramp", from: 50, to: 70 } },
    },
    {
      kind: "step",
      step: { part: "main", seconds: 1_200, target: { kind: "steady", percent: 105 } },
    },
    {
      kind: "step",
      step: { part: "cool-down", seconds: 600, target: { kind: "steady", percent: 45 } },
    },
  ],
};

interface Part {
  readonly seconds: number;
  readonly watts: number | null;
  readonly bpm: number;
}

function fourReps(reps: readonly [number, number, number, number]): Part[] {
  const rest = { seconds: 240, watts: 148, bpm: 135 };
  const rep = (watts: number, index: number): Part => ({ seconds: 480, watts, bpm: 158 + index });
  return [
    { seconds: 1_200, watts: 180, bpm: 128 },
    rep(reps[0], 0),
    rest,
    rep(reps[1], 1),
    rest,
    rep(reps[2], 2),
    rest,
    rep(reps[3], 3),
    { seconds: 960, watts: 131, bpm: 124 },
  ];
}

const HELD = fourReps([274, 276, 277, 279]);
const BELOW = fourReps([274, 276, 277, 250]);
const SHORT_REPS: Part[] = HELD.map((part, index) =>
  index % 2 === 1 && index < 8 ? { ...part, seconds: 300 } : part,
);
const STEADY_TEST_RIDE: Part[] = [
  { seconds: 900, watts: 160, bpm: 125 },
  { seconds: 1_200, watts: 296, bpm: 170 },
  { seconds: 600, watts: 120, bpm: 128 },
];
const TEST_RIDE: Part[] = [
  { seconds: 900, watts: 150, bpm: 125 },
  { seconds: 60, watts: 310, bpm: 150 },
  { seconds: 120, watts: 130, bpm: 135 },
  { seconds: 60, watts: 312, bpm: 155 },
  { seconds: 120, watts: 130, bpm: 138 },
  { seconds: 1_200, watts: 295, bpm: 172 },
  { seconds: 600, watts: 120, bpm: 128 },
];

interface Planned {
  readonly index: number;
  readonly dateKey: number;
  readonly name?: string;
  readonly kind?: string;
  readonly content?: PlanWorkoutContent;
}

function workoutId(index: number): string {
  return `${"0".repeat(24)}${String(index).padStart(2, "0")}`;
}

function rideKey(index: number): string {
  return String(index).padStart(2, "0").repeat(32);
}

async function seedPlan(store: Store, planned: readonly Planned[]): Promise<void> {
  const workouts = planned.map((entry): PlanWorkoutRecord => ({
    id: workoutId(entry.index),
    planId: PLAN_ID,
    dateKey: entry.dateKey,
    sport: "Ride",
    name: entry.name ?? "Threshold 4×8",
    durationS: 4_800,
    structureJson: canonicalJson({
      ...(entry.kind === undefined ? {} : { kind: entry.kind }),
      content: entry.content ?? THRESHOLD_4X8,
    }),
    origin: "coach",
    deviceId: "test-device",
    hlcPhysicalMs: 1,
    hlcCounter: 0,
  }));
  await createPlanRepository(store).replace(
    {
      id: PLAN_ID,
      originId: null,
      name: "Synthetic build",
      primaryGoal: "Ride stronger",
      startDateKey: PLAN_START,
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
    workouts,
  );
  await store.run(
    `INSERT INTO planning_plan (plan_id,status,version,current_revision_number,activated_at_ms,updated_at_ms,device_id,hlc_physical_ms,hlc_counter)
     VALUES (?,'active',1,1,1,1,'test-device',1,0)`,
    [PLAN_ID],
  );
}

async function seedConfirmedRide(
  store: Store,
  ride: {
    readonly index: number;
    readonly dateKey: number;
    readonly workout: number;
    readonly parts: readonly Part[];
    readonly lapsInFile?: boolean;
    readonly power?: boolean;
  },
): Promise<void> {
  const key = rideKey(ride.index);
  const startS = Math.floor(msOf(ride.dateKey, "08:00:00.000") / 1_000);
  await seedRide(store, { key, startMs: startS * 1_000 });
  const providerActivityId = `i${ride.dateKey}`;
  if (ride.lapsInFile === true) {
    const artifact = `${"f".repeat(62)}${String(ride.index).padStart(2, "0")}`;
    await store.run(
      "INSERT INTO source_artifact(artifact_key,source,lane,external_id,artifact_kind,archive_address,archive_rel_path,archive_epoch_s) VALUES(?,?,?,?,?,?,?,?)",
      [
        artifact,
        "intervals-icu",
        "activities",
        providerActivityId,
        "snapshot",
        "d".repeat(64),
        `1998/${artifact}.json.gz`,
        startS,
      ],
    );
    await store.run(
      "INSERT INTO source_record(id,workout_key,session_key,source,external_id,raw_sha256,quality_rank,payload_json,artifact_key) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        `${"e".repeat(62)}${String(ride.index).padStart(2, "0")}`,
        key,
        key,
        "intervals-icu",
        providerActivityId,
        "c".repeat(64),
        1,
        canonicalJson({
          activity: { id: providerActivityId, type: "Ride", icu_ftp: 282 },
          concerns: {},
          dedup: {
            distance_m: 30_000,
            duration_s: 4_800,
            is_transition: false,
            sport_family: "cycling",
            start_utc: startS,
          },
          schema_version: 1,
        }),
        artifact,
      ],
    );
  } else {
    let at = startS;
    for (const [lap, part] of ride.parts.entries()) {
      await store.run(
        "INSERT INTO lap (lap_key, session_key, lap_seq, start_utc, elapsed_s, timer_s, distance_m, summary_json) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)",
        [
          `${String(ride.index).padStart(2, "0")}${lap.toString(16).padStart(62, "0")}`,
          key,
          lap,
          at,
          part.seconds,
          part.seconds,
        ],
      );
      at += part.seconds;
    }
  }
  const samples = ride.parts.flatMap((part) =>
    Array.from({ length: part.seconds }, () => ({ watts: part.watts, bpm: part.bpm })),
  );
  const power: [string, "time" | "value", (number | null)[]][] =
    ride.power === false ? [] : [["power", "value", samples.map(({ watts }) => watts)]];
  const channels: [string, "time" | "value", (number | null)[]][] = [
    ["time", "time", samples.map((_, offset) => startS + offset)],
    ...power,
    ["heart_rate", "value", samples.map(({ bpm }) => bpm)],
  ];
  for (const [channel, [name, kind, values]] of channels.entries()) {
    const encoded = encodeStream(kind, values);
    await store.run(
      "INSERT INTO stream (stream_key, session_key, channel, encoding, sample_rate, n, data) VALUES (?, ?, ?, ?, NULL, ?, ?)",
      [
        `${String(ride.index).padStart(2, "0")}${String(channel).padStart(62, "b")}`,
        key,
        name,
        encoded.encoding,
        encoded.n,
        encoded.data,
      ],
    );
  }
  await createPlanWorkoutMatchRepository(store).observe({
    id: `${"0".repeat(22)}M${String(ride.index).padStart(3, "0")}`,
    planId: PLAN_ID,
    planWorkoutId: workoutId(ride.workout),
    activityId: key,
    providerActivityId: ride.lapsInFile === true ? providerActivityId : null,
    providerEventId: null,
    source: "heuristic",
    decision: "confirmed",
    activityDateKey: ride.dateKey,
    activitySport: "cycling",
    activityDurationS: 4_800,
    observedAtMs: 1,
    decidedAtMs: 1,
    deviceId: "test-device",
    hlcPhysicalMs: 1,
    hlcCounter: 0,
  });
}

function countingRideFile(): RideFilePort & { readonly reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    read: async (providerActivityId) => {
      reads.push(providerActivityId);
      return { kind: "none" };
    },
    streams: async (providerActivityId) => {
      reads.push(`streams:${providerActivityId}`);
      return { kind: "none" };
    },
  };
}

async function proposed(
  setup: (store: Store) => Promise<void>,
  rideFile: RideFilePort = countingRideFile(),
) {
  const test = await ftpHarness(undefined, { rideFile });
  await setup(test.store);
  await test.estimates(14, 291);
  await test.sync();
  const proposal = (await test.read()).proposal;
  if (proposal.kind !== "shown" || proposal.basis.kind !== "drift") {
    throw new TypeError(`expected a drift proposal, got ${proposal.kind}`);
  }
  return proposal.basis.ride;
}

describe("one FTP: the ride sentence's ride", () => {
  it("reads the newest confirmed, lap-aligned threshold ride in the 14 days", async () => {
    const ride = await proposed(async (store) => {
      await seedPlan(store, [
        { index: 1, dateKey: 19980812 },
        { index: 2, dateKey: 19980817 },
      ]);
      await seedConfirmedRide(store, { index: 1, dateKey: 19980812, workout: 1, parts: BELOW });
      await seedConfirmedRide(store, { index: 2, dateKey: 19980817, workout: 2, parts: HELD });
      await seedRide(store, { key: rideKey(3), startMs: msOf(19980818), icuFtp: 282 });
    });
    expect(ride).toEqual({
      name: "Threshold 4×8",
      dateKey: 19980817,
      result: { kind: "held", lowWatts: 274, highWatts: 279, heartRateLevel: true },
    });
  });

  it("says below when the newest such ride came in below its targets", async () => {
    const ride = await proposed(async (store) => {
      await seedPlan(store, [
        { index: 1, dateKey: 19980812 },
        { index: 2, dateKey: 19980817 },
      ]);
      await seedConfirmedRide(store, { index: 1, dateKey: 19980812, workout: 1, parts: HELD });
      await seedConfirmedRide(store, { index: 2, dateKey: 19980817, workout: 2, parts: BELOW });
    });
    expect(ride).toEqual({
      name: "Threshold 4×8",
      dateKey: 19980817,
      result: { kind: "below" },
    });
  });

  it("passes over a newer lap-aligned ride with no power over time", async () => {
    const ride = await proposed(async (store) => {
      await seedPlan(store, [
        { index: 1, dateKey: 19980812 },
        { index: 2, dateKey: 19980817 },
      ]);
      await seedConfirmedRide(store, { index: 1, dateKey: 19980812, workout: 1, parts: HELD });
      await seedConfirmedRide(store, {
        index: 2,
        dateKey: 19980817,
        workout: 2,
        parts: HELD,
        power: false,
      });
    });
    expect(ride).toEqual({
      name: "Threshold 4×8",
      dateKey: 19980812,
      result: { kind: "held", lowWatts: 274, highWatts: 279, heartRateLevel: true },
    });
  });

  it("passes over a newer ride whose power dropped out after the warm-up", async () => {
    const meterDiedAfterWarmUp = HELD.map((part, index) =>
      index === 0 ? part : { ...part, watts: null },
    );
    const ride = await proposed(async (store) => {
      await seedPlan(store, [
        { index: 1, dateKey: 19980812 },
        { index: 2, dateKey: 19980817 },
      ]);
      await seedConfirmedRide(store, { index: 1, dateKey: 19980812, workout: 1, parts: HELD });
      await seedConfirmedRide(store, {
        index: 2,
        dateKey: 19980817,
        workout: 2,
        parts: meterDiedAfterWarmUp,
      });
    });
    expect(ride).toMatchObject({ dateKey: 19980812, result: { kind: "held" } });
  });

  it("leaves FTP test rides out", async () => {
    const ride = await proposed(async (store) => {
      await seedPlan(store, [
        { index: 1, dateKey: 19980812 },
        { index: 2, dateKey: 19980817, name: "20-minute FTP test", content: FTP_TEST },
      ]);
      await seedConfirmedRide(store, { index: 1, dateKey: 19980812, workout: 1, parts: HELD });
      await seedConfirmedRide(store, {
        index: 2,
        dateKey: 19980817,
        workout: 2,
        parts: TEST_RIDE,
      });
    });
    expect(ride).toMatchObject({ dateKey: 19980812, result: { kind: "held" } });
  });

  const testMarks: readonly (readonly [string, Omit<Planned, "index" | "dateKey">, Part[]])[] = [
    ["zone", { content: FTP_TEST_NO_ALL_OUT }, STEADY_TEST_RIDE],
    ["kind", { kind: "ftp-test" }, HELD],
    ["name", { name: "20-minute FTP test" }, HELD],
  ];
  for (const [mark, planned, parts] of testMarks) {
    it(`leaves out an FTP test known only by its ${mark}`, async () => {
      const ride = await proposed(async (store) => {
        await seedPlan(store, [
          { index: 1, dateKey: 19980812 },
          { index: 2, dateKey: 19980817, ...planned },
        ]);
        await seedConfirmedRide(store, { index: 1, dateKey: 19980812, workout: 1, parts: BELOW });
        await seedConfirmedRide(store, { index: 2, dateKey: 19980817, workout: 2, parts });
      });
      expect(ride).toEqual({ name: "Threshold 4×8", dateKey: 19980812, result: { kind: "below" } });
    });
  }

  it("leaves the ride out while confirming and brings it back on cancel", async () => {
    const test = await ftpHarness(undefined, { rideFile: countingRideFile() });
    await seedPlan(test.store, [{ index: 1, dateKey: 19980817 }]);
    await seedConfirmedRide(test.store, { index: 1, dateKey: 19980817, workout: 1, parts: HELD });
    await test.estimates(14, 291);
    await test.sync();
    const shown = (await test.read()).proposal;
    if (shown.kind !== "shown") throw new TypeError(`expected a shown proposal, got ${shown.kind}`);
    const rideOf = (proposal: PlanCalendarFtpRead["proposal"]) =>
      proposal.kind !== "none" && proposal.basis.kind === "drift" ? proposal.basis.ride : undefined;
    expect(rideOf(shown)).toMatchObject({ dateKey: 19980817 });
    const confirming = (await test.answer("use", { kind: "shown", watts: shown.watts })).proposal;
    expect(confirming.kind).toBe("confirming");
    expect(rideOf(confirming)).toBeNull();
    const cancelled = await test.answer("cancel", { kind: "confirming", watts: shown.watts });
    expect(cancelled.proposal.kind).toBe("shown");
    expect(rideOf(cancelled.proposal)).toMatchObject({ dateKey: 19980817 });
  });

  it("reads rides from 13 days ago and not from 14", async () => {
    const thirteen = addCivilDays(TODAY, -13);
    const fourteen = addCivilDays(TODAY, -14);
    const inside = await proposed(async (store) => {
      await seedPlan(store, [{ index: 1, dateKey: thirteen }]);
      await seedConfirmedRide(store, { index: 1, dateKey: thirteen, workout: 1, parts: HELD });
    });
    expect(inside).toMatchObject({ dateKey: thirteen });
    const outside = await proposed(async (store) => {
      await seedPlan(store, [{ index: 1, dateKey: fourteen }]);
      await seedConfirmedRide(store, { index: 1, dateKey: fourteen, workout: 1, parts: HELD });
    });
    expect(outside).toBeNull();
  });

  it("gives no sentence when the newest such ride has no as-planned work step", async () => {
    const ride = await proposed(async (store) => {
      await seedPlan(store, [
        { index: 1, dateKey: 19980812 },
        { index: 2, dateKey: 19980817 },
      ]);
      await seedConfirmedRide(store, { index: 1, dateKey: 19980812, workout: 1, parts: HELD });
      await seedConfirmedRide(store, {
        index: 2,
        dateKey: 19980817,
        workout: 2,
        parts: SHORT_REPS,
      });
    });
    expect(ride).toBeNull();
  });

  it("passes over a ride whose file laps are not read yet, and never downloads its file or streams", async () => {
    const rideFile = countingRideFile();
    const ride = await proposed(async (store) => {
      await seedPlan(store, [
        { index: 1, dateKey: 19980812 },
        { index: 2, dateKey: 19980817 },
      ]);
      await seedConfirmedRide(store, { index: 1, dateKey: 19980812, workout: 1, parts: BELOW });
      await seedConfirmedRide(store, {
        index: 2,
        dateKey: 19980817,
        workout: 2,
        parts: HELD,
        lapsInFile: true,
      });
    }, rideFile);
    expect(ride).toMatchObject({ dateKey: 19980812, result: { kind: "below" } });
    expect(rideFile.reads).toEqual([]);
  });

  it("uses a ride's file laps once they are stored", async () => {
    const ride = await proposed(async (store) => {
      await seedPlan(store, [{ index: 2, dateKey: 19980817 }]);
      await seedConfirmedRide(store, {
        index: 2,
        dateKey: 19980817,
        workout: 2,
        parts: HELD,
        lapsInFile: true,
      });
      let startUtc = Math.floor(msOf(19980817, "08:00:00.000") / 1_000);
      const laps = HELD.map((part) => {
        const lap = { startUtc, elapsedS: part.seconds, timerS: part.seconds };
        startUtc += part.seconds;
        return lap;
      });
      await createRideFileLapRepository(store).save(rideKey(2), {
        kind: "file",
        readAtMs: 1,
        laps,
      });
    });
    expect(ride).toMatchObject({ dateKey: 19980817, result: { kind: "held" } });
  });
});
