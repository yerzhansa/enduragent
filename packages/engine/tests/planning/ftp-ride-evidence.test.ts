import { describe, expect, it } from "vitest";
import type { PlanWorkoutContent, PlanWorkoutStep } from "@enduragent/coach-contract";
import { ftpRideCandidate, ftpRideEvidence } from "../../src/planning/ftp-ride-evidence.js";
import {
  ridePlanDetail,
  type RideLap,
  type RideLaps,
  type RideSample,
} from "../../src/planning/planned-done.js";

const FTP = 282;

function threshold(work: PlanWorkoutStep["target"], reps = 4): PlanWorkoutContent {
  return {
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
        times: reps,
        steps: [
          { part: "interval", seconds: 480, target: work },
          { part: "recovery", seconds: 240, target: { kind: "steady", percent: 50 } },
        ],
      },
      {
        kind: "step",
        step: { part: "cool-down", seconds: 720, target: { kind: "steady", percent: 45 } },
      },
    ],
  };
}

const THRESHOLD_4X8 = threshold({ kind: "range", low: 94, high: 99 });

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

interface Part {
  readonly seconds: number;
  readonly watts: number | null;
  readonly bpm?: number | null;
}

function ridden(parts: readonly Part[]): { laps: RideLap[]; samples: RideSample[] } {
  const laps: RideLap[] = [];
  const samples: RideSample[] = [];
  let startS = 0;
  for (const part of parts) {
    laps.push({ startS, elapsedS: part.seconds, timerS: part.seconds });
    for (let offset = 0; offset < part.seconds; offset += 1) {
      samples.push({
        offsetS: startS + offset,
        power: part.watts,
        heartRate: part.bpm === undefined ? 150 : part.bpm,
      });
    }
    startS += part.seconds;
  }
  return { laps, samples };
}

interface Rep {
  readonly watts: number;
  readonly bpm?: number | null;
  readonly seconds?: number;
}

function fourReps(reps: readonly [Rep, Rep, Rep, Rep]): Part[] {
  const rest = { seconds: 240, watts: 148, bpm: 135 };
  const [first, second, third, fourth] = reps;
  const rep = (entry: Rep): Part => ({
    seconds: entry.seconds ?? 480,
    watts: entry.watts,
    bpm: entry.bpm,
  });
  return [
    { seconds: 1_200, watts: 180, bpm: 128 },
    rep(first),
    rest,
    rep(second),
    rest,
    rep(third),
    rest,
    rep(fourth),
    { seconds: 960, watts: 131, bpm: 124 },
  ];
}

function evidence(
  parts: readonly Part[],
  options: {
    readonly content?: PlanWorkoutContent;
    readonly name?: string;
    readonly ftpWatts?: number | null;
    readonly laps?: RideLaps;
  } = {},
) {
  const ride = ridden(parts);
  const content = options.content ?? THRESHOLD_4X8;
  return ftpRideEvidence(
    { name: options.name ?? "Threshold 4×8", kind: null, content },
    ridePlanDetail({
      planWorkoutId: "0000000000000000000000000A",
      plannedS: 4_800,
      content,
      ftpWatts: options.ftpWatts === undefined ? FTP : options.ftpWatts,
      ride: { seconds: 4_800, load: 96, averagePowerW: 214 },
      laps: options.laps ?? { kind: "read", laps: ride.laps, readAtMs: 1 },
      samples: ride.samples,
      heartRateZoneSeconds: null,
      race: null,
    }),
  );
}

const HELD = fourReps([
  { watts: 274, bpm: 158 },
  { watts: 276, bpm: 160 },
  { watts: 277, bpm: 161 },
  { watts: 279, bpm: 162 },
]);

describe("the ride sentence in the FTP proposal", () => {
  it("says a ride held its range with heart rate level", () => {
    expect(evidence(HELD)).toEqual({
      kind: "compared",
      result: { kind: "held", lowWatts: 274, highWatts: 279, heartRateLevel: true },
    });
  });

  it("says a ride held its range without the heart-rate clause when heart rate rose", () => {
    const rising = fourReps([
      { watts: 274, bpm: 150 },
      { watts: 276, bpm: 154 },
      { watts: 277, bpm: 157 },
      { watts: 279, bpm: 162 },
    ]);
    expect(evidence(rising)).toEqual({
      kind: "compared",
      result: { kind: "held", lowWatts: 274, highWatts: 279, heartRateLevel: false },
    });
  });

  it("drops the heart-rate clause when the ride has no heart rate", () => {
    const noHeartRate = fourReps([
      { watts: 274, bpm: null },
      { watts: 276, bpm: null },
      { watts: 277, bpm: null },
      { watts: 279, bpm: null },
    ]);
    expect(evidence(noHeartRate)).toEqual({
      kind: "compared",
      result: { kind: "held", lowWatts: 274, highWatts: 279, heartRateLevel: false },
    });
  });

  it("calls heart rate level at exactly 5 bpm of rise and not at 6", () => {
    const rise = (bpm: number) =>
      evidence(
        fourReps([
          { watts: 274, bpm: 156 },
          { watts: 276, bpm: 157 },
          { watts: 277, bpm: 158 },
          { watts: 279, bpm: 156 + bpm },
        ]),
      );
    expect(rise(5)).toMatchObject({ result: { kind: "held", heartRateLevel: true } });
    expect(rise(6)).toMatchObject({ result: { kind: "held", heartRateLevel: false } });
  });

  it("says a ride came in below its targets when an as-planned work step is below", () => {
    const below = fourReps([
      { watts: 274, bpm: 158 },
      { watts: 276, bpm: 160 },
      { watts: 277, bpm: 161 },
      { watts: 250, bpm: 162 },
    ]);
    expect(evidence(below)).toEqual({ kind: "compared", result: { kind: "below" } });
  });

  it("says below when every work step is below its targets", () => {
    const allBelow = fourReps([{ watts: 240 }, { watts: 241 }, { watts: 242 }, { watts: 243 }]);
    expect(evidence(allBelow)).toEqual({ kind: "compared", result: { kind: "below" } });
  });

  it("leaves short steps out of the range and out of the below rule", () => {
    const shortFourth = fourReps([
      { watts: 274, bpm: 158 },
      { watts: 276, bpm: 160 },
      { watts: 279, bpm: 162 },
      { watts: 230, bpm: 170, seconds: 370 },
    ]);
    expect(evidence(shortFourth)).toEqual({
      kind: "compared",
      result: { kind: "held", lowWatts: 274, highWatts: 279, heartRateLevel: true },
    });
  });

  it("gives one step's watts without the heart-rate clause when one work step is as planned", () => {
    const oneAsPlanned = fourReps([
      { watts: 276, bpm: 158 },
      { watts: 250, bpm: 159, seconds: 300 },
      { watts: 251, bpm: 160, seconds: 300 },
      { watts: 252, bpm: 161, seconds: 300 },
    ]);
    expect(evidence(oneAsPlanned)).toEqual({
      kind: "compared",
      result: { kind: "held", lowWatts: 276, highWatts: 276, heartRateLevel: false },
    });
  });

  it("gives one watts value when every as-planned work step averaged the same", () => {
    const same = fourReps([{ watts: 276 }, { watts: 276 }, { watts: 276 }, { watts: 276 }]);
    expect(evidence(same)).toMatchObject({ result: { lowWatts: 276, highWatts: 276 } });
  });

  it("gives no sentence when no work step is as planned", () => {
    const allShort = fourReps([
      { watts: 274, seconds: 300 },
      { watts: 276, seconds: 300 },
      { watts: 277, seconds: 300 },
      { watts: 279, seconds: 300 },
    ]);
    expect(evidence(allShort)).toEqual({ kind: "compared", result: null });
  });

  it("leaves out an FTP test by its all-out step, its zone, its kind or its name", () => {
    const threshold4x8 = { name: "Threshold 4×8", kind: null, content: THRESHOLD_4X8 };
    const steadyTest: PlanWorkoutContent = {
      ...THRESHOLD_4X8,
      zone: "ftp-test",
      blocks: [
        {
          kind: "step",
          step: { part: "main", seconds: 1_200, target: { kind: "steady", percent: 105 } },
        },
      ],
    };
    expect(ftpRideCandidate(threshold4x8)).toBe(true);
    expect(ftpRideCandidate({ ...threshold4x8, content: FTP_TEST })).toBe(false);
    expect(ftpRideCandidate({ ...threshold4x8, content: steadyTest })).toBe(false);
    expect(ftpRideCandidate({ ...threshold4x8, kind: "ftp-test" })).toBe(false);
    expect(ftpRideCandidate({ ...threshold4x8, name: "20-minute FTP test" })).toBe(false);
  });

  it("does not compare an FTP test's own ride", () => {
    const testRide: Part[] = [
      { seconds: 900, watts: 150, bpm: 125 },
      { seconds: 60, watts: 310, bpm: 150 },
      { seconds: 120, watts: 130, bpm: 135 },
      { seconds: 60, watts: 312, bpm: 155 },
      { seconds: 120, watts: 130, bpm: 138 },
      { seconds: 1_200, watts: 295, bpm: 172 },
      { seconds: 600, watts: 120, bpm: 128 },
    ];
    expect(evidence(testRide, { content: FTP_TEST })).toEqual({ kind: "not-compared" });
    expect(evidence(HELD, { name: "20-minute FTP test" })).toEqual({ kind: "not-compared" });
  });

  it("leaves out a planned workout with no work step at 88% of FTP or more", () => {
    const planned = (content: PlanWorkoutContent) =>
      ftpRideCandidate({ name: "Threshold 4×8", kind: null, content });
    expect(planned(threshold({ kind: "range", low: 88, high: 94 }))).toBe(true);
    expect(planned(threshold({ kind: "range", low: 87, high: 92 }))).toBe(false);
    expect(
      planned({
        ...THRESHOLD_4X8,
        zone: "endurance",
        blocks: [
          {
            kind: "step",
            step: { part: "warm-up", seconds: 600, target: { kind: "steady", percent: 90 } },
          },
          {
            kind: "step",
            step: { part: "main", seconds: 6_000, target: { kind: "steady", percent: 65 } },
          },
        ],
      }),
    ).toBe(false);
  });

  it("does not compare a ride whose work steps are all under 88% of FTP", () => {
    const tempo = threshold({ kind: "range", low: 87, high: 92 });
    const reps = fourReps([{ watts: 250 }, { watts: 251 }, { watts: 252 }, { watts: 253 }]);
    expect(evidence(reps, { content: tempo })).toEqual({ kind: "not-compared" });
  });

  it("compares a ride whose work steps start at 88% of FTP", () => {
    const sweetSpot = threshold({ kind: "range", low: 88, high: 94 });
    const reps = fourReps([{ watts: 254 }, { watts: 256 }, { watts: 258 }, { watts: 260 }]);
    expect(evidence(reps, { content: sweetSpot })).toMatchObject({
      kind: "compared",
      result: { kind: "held", lowWatts: 254, highWatts: 260 },
    });
  });

  it("reads a steady target and a ramp by their lowest percent", () => {
    const reps = fourReps([{ watts: 254 }, { watts: 256 }, { watts: 258 }, { watts: 260 }]);
    expect(evidence(reps, { content: threshold({ kind: "steady", percent: 88 }) })).toMatchObject({
      kind: "compared",
    });
    expect(evidence(reps, { content: threshold({ kind: "steady", percent: 87 }) })).toEqual({
      kind: "not-compared",
    });
    expect(evidence(reps, { content: threshold({ kind: "ramp", from: 95, to: 87 }) })).toEqual({
      kind: "not-compared",
    });
  });

  it("does not compare a ride whose laps are not lined up with its steps", () => {
    expect(evidence(HELD, { laps: { kind: "reading" } })).toEqual({ kind: "not-compared" });
    expect(evidence(HELD, { laps: { kind: "read", laps: [], readAtMs: 1 } })).toEqual({
      kind: "not-compared",
    });
  });

  it("does not compare a lap-aligned ride with no power over time", () => {
    const noPower = HELD.map((part) => ({ ...part, watts: null }));
    expect(evidence(noPower)).toEqual({ kind: "not-compared" });
  });

  it("does not compare a ride whose power drops out in every as-planned work step", () => {
    const meterDiedAfterWarmUp = HELD.map((part, index) =>
      index === 0 ? part : { ...part, watts: null },
    );
    expect(evidence(meterDiedAfterWarmUp)).toEqual({ kind: "not-compared" });
  });

  it("does not compare a ride with no known FTP", () => {
    expect(evidence(HELD, { ftpWatts: null })).toEqual({ kind: "not-compared" });
  });
});
