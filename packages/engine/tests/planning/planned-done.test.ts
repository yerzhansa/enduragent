import { describe, expect, it } from "vitest";
import {
  PLAN_CALENDAR_SERIES_POINTS,
  PlanCalendarRidePlanDetailSchema,
  type PlanWorkoutContent,
  type PlanWorkoutStep,
} from "@enduragent/coach-contract";
import {
  ridePlanDetail,
  type RideLap,
  type RideLaps,
  type RidePlanInput,
  type RideSample,
} from "../../src/planning/planned-done.js";

const WORKOUT = "0000000000000000000000000A";

const THRESHOLD_4X8: PlanWorkoutContent = {
  version: 1,
  zone: "sweet-spot",
  load: 104,
  why: "sustained-power",
  blocks: [
    {
      kind: "step",
      step: { part: "warm-up", seconds: 1_200, target: { kind: "ramp", from: 53, to: 71 } },
    },
    {
      kind: "repeat",
      times: 4,
      steps: [
        { part: "interval", seconds: 480, target: { kind: "range", low: 94, high: 99 } },
        { part: "recovery", seconds: 240, target: { kind: "steady", percent: 55 } },
      ],
    },
    {
      kind: "step",
      step: { part: "cool-down", seconds: 720, target: { kind: "steady", percent: 50 } },
    },
  ],
};

interface Ridden {
  readonly seconds: number;
  readonly watts: number | null;
  readonly bpm?: number;
}

function ridden(parts: readonly Ridden[]): { laps: RideLap[]; samples: RideSample[] } {
  const laps: RideLap[] = [];
  const samples: RideSample[] = [];
  let startS = 0;
  for (const part of parts) {
    laps.push({ startS, elapsedS: part.seconds, timerS: part.seconds });
    for (let offset = 0; offset < part.seconds; offset += 1) {
      samples.push({ offsetS: startS + offset, power: part.watts, heartRate: part.bpm ?? 150 });
    }
    startS += part.seconds;
  }
  return { laps, samples };
}

function autoLaps(rideS: number, lapS: number): RideLap[] {
  const laps: RideLap[] = [];
  for (let startS = 0; startS < rideS; startS += lapS) {
    const seconds = Math.min(lapS, rideS - startS);
    laps.push({ startS, elapsedS: seconds, timerS: seconds });
  }
  return laps;
}

const ENDURANCE_2H30: PlanWorkoutContent = {
  version: 1,
  zone: "endurance",
  load: 120,
  why: "aerobic-base",
  blocks: [
    {
      kind: "step",
      step: { part: "warm-up", seconds: 900, target: { kind: "ramp", from: 50, to: 65 } },
    },
    {
      kind: "step",
      step: { part: "main", seconds: 7_200, target: { kind: "range", low: 65, high: 72 } },
    },
    {
      kind: "step",
      step: { part: "cool-down", seconds: 900, target: { kind: "steady", percent: 50 } },
    },
  ],
};

const FTP_TEST: PlanWorkoutContent = {
  version: 1,
  zone: "ftp-test",
  load: 70,
  why: "set-ftp",
  blocks: [
    {
      kind: "step",
      step: { part: "warm-up", seconds: 840, target: { kind: "ramp", from: 45, to: 65 } },
    },
    { kind: "step", step: { part: "main", seconds: 1_200, target: { kind: "max" } } },
    {
      kind: "step",
      step: { part: "cool-down", seconds: 900, target: { kind: "steady", percent: 45 } },
    },
  ],
};

const READ_AT_MS = 903_484_800_000;

function detail({
  laps,
  ...overrides
}: Partial<Omit<RidePlanInput, "laps">> &
  Pick<RidePlanInput, "samples"> & { readonly laps: readonly RideLap[] | RideLaps }) {
  return PlanCalendarRidePlanDetailSchema.parse(
    ridePlanDetail({
      planWorkoutId: WORKOUT,
      plannedS: 4_800,
      race: null,
      content: THRESHOLD_4X8,
      ftpWatts: 282,
      ride: { seconds: 4_440, load: 96, averagePowerW: 214 },
      heartRateZoneSeconds: null,
      laps: "kind" in laps ? laps : { kind: "read", laps, readAtMs: READ_AT_MS },
      ...overrides,
    }),
  );
}

function steps(value: ReturnType<typeof detail>) {
  if (value.kind !== "steps") throw new Error("Expected steps");
  return value;
}

function byLaps(value: ReturnType<typeof detail>) {
  const alignment = steps(value).alignedBy;
  if (alignment.kind !== "laps") throw new Error("Expected laps");
  return alignment;
}

const BOARD_PARTS: readonly Ridden[] = [
  { seconds: 1_200, watts: 176 },
  { seconds: 480, watts: 274 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 276 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 279 },
  { seconds: 240, watts: 148 },
  { seconds: 370, watts: 268 },
  { seconds: 660, watts: 140 },
];

const BOARD_RIDE = ridden(BOARD_PARTS);

const AS_PLANNED: readonly Ridden[] = [
  { seconds: 1_200, watts: 176 },
  { seconds: 480, watts: 274 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 276 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 279 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 270 },
  { seconds: 240, watts: 148 },
  { seconds: 720, watts: 140 },
];

function pausedRide(
  parts: readonly Ridden[],
  pause: { readonly lap: number; readonly afterS: number; readonly seconds: number },
): { laps: RideLap[]; samples: RideSample[] } {
  const laps: RideLap[] = [];
  const samples: RideSample[] = [];
  let clockS = 0;
  for (const [index, part] of parts.entries()) {
    const startS = clockS;
    const pausedS = index === pause.lap ? pause.seconds : 0;
    for (let offset = 0; offset < part.seconds; offset += 1) {
      if (offset === pause.afterS) clockS += pausedS;
      samples.push({ offsetS: clockS, power: part.watts, heartRate: 150 });
      clockS += 1;
    }
    if (pause.afterS >= part.seconds) clockS += pausedS;
    laps.push({ startS, elapsedS: part.seconds + pausedS, timerS: part.seconds });
  }
  return { laps, samples };
}

interface Recording {
  readonly written: (offsetS: number, lap: number) => boolean;
  readonly powered?: (offsetS: number, lap: number) => boolean;
}

function recordedRide(
  parts: readonly Ridden[],
  { written, powered = () => true }: Recording,
): { laps: RideLap[]; samples: RideSample[] } {
  const laps: RideLap[] = [];
  const samples: RideSample[] = [];
  let startS = 0;
  for (const [lap, part] of parts.entries()) {
    for (let offset = 0; offset < part.seconds; offset += 1) {
      if (!written(offset, lap)) continue;
      const power = powered(offset, lap) ? part.watts : null;
      samples.push({ offsetS: startS + offset, power, heartRate: 150 });
    }
    laps.push({ startS, elapsedS: part.seconds, timerS: part.seconds });
    startS += part.seconds;
  }
  return { laps, samples };
}

const SMART_GAPS = [1, 3, 8, 2, 5, 7, 4, 6];

function smartOffsets(untilS: number): ReadonlySet<number> {
  const offsets = new Set<number>();
  let at = 0;
  for (let index = 0; at < untilS; index += 1) {
    offsets.add(at);
    at += SMART_GAPS[index % SMART_GAPS.length] ?? 1;
  }
  return offsets;
}

const SMART_OFFSETS = smartOffsets(1_200);

function microIntervals(blocks: readonly number[]): PlanWorkoutContent {
  return {
    version: 1,
    zone: "sweet-spot",
    load: 150,
    why: "sustained-power",
    blocks: blocks.map((times) => ({
      kind: "repeat",
      times,
      steps: [
        { part: "interval", seconds: 30, target: { kind: "range", low: 110, high: 120 } },
        { part: "recovery", seconds: 30, target: { kind: "steady", percent: 50 } },
      ],
    })),
  };
}

function alignmentOf(parts: readonly Ridden[], content = THRESHOLD_4X8) {
  const ride = ridden(parts);
  return steps(detail({ content, laps: ride.laps, samples: ride.samples })).alignedBy;
}

function spans(alignment: ReturnType<typeof byLaps>) {
  return alignment.slots.map((slot) => [slot.firstStep, slot.lastStep, slot.done.kind]);
}

function intervalWorkout(
  times: number,
  [warmUpS, workS, restS, coolDownS]: readonly [number, number, number, number],
): PlanWorkoutContent {
  return {
    version: 1,
    zone: "sweet-spot",
    load: 30,
    why: "sustained-power",
    blocks: [
      {
        kind: "step",
        step: { part: "warm-up", seconds: warmUpS, target: { kind: "range", low: 45, high: 65 } },
      },
      {
        kind: "repeat",
        times,
        steps: [
          { part: "interval", seconds: workS, target: { kind: "range", low: 88, high: 94 } },
          { part: "recovery", seconds: restS, target: { kind: "steady", percent: 50 } },
        ],
      },
      {
        kind: "step",
        step: { part: "cool-down", seconds: coolDownS, target: { kind: "steady", percent: 45 } },
      },
    ],
  };
}

function steadyWorkout(
  parts: readonly (readonly [PlanWorkoutStep["part"], number])[],
): PlanWorkoutContent {
  return {
    version: 1,
    zone: "endurance",
    load: 40,
    why: "aerobic-base",
    blocks: parts.map(([part, seconds]) => ({
      kind: "step",
      step: { part, seconds, target: { kind: "range", low: 56, high: 75 } },
    })),
  };
}

function readingOf(content: PlanWorkoutContent, lapSeconds: readonly number[]) {
  const { laps } = ridden(lapSeconds.map((seconds) => ({ seconds, watts: null })));
  const rideS = lapSeconds.reduce((total, seconds) => total + seconds, 0);
  const alignment = steps(
    detail({
      content,
      plannedS: null,
      ride: { seconds: rideS, load: 40, averagePowerW: null },
      laps,
      samples: null,
    }),
  ).alignedBy;
  return alignment.kind === "laps" ? spans(alignment) : `${alignment.kind}/${alignment.reason}`;
}

describe("planned against done for one ride", () => {
  it("reproduces the board's rows when the last rest folds into the cool-down", () => {
    const result = detail({
      laps: BOARD_RIDE.laps,
      samples: BOARD_RIDE.samples,
    });
    const laps = byLaps(result);

    expect(steps(result).whole).toEqual({
      plannedS: 4_800,
      plannedLoad: 104,
      doneS: 4_440,
      doneLoad: 96,
      doneAveragePowerW: 214,
      length: { kind: "short", seconds: 360 },
    });
    expect(laps.rows).toEqual([
      { kind: "step", slot: 0 },
      {
        kind: "repeat",
        role: "work",
        reps: [
          { rep: 1, slot: 1 },
          { rep: 2, slot: 3 },
          { rep: 3, slot: 5 },
        ],
        averagePowerW: 276,
      },
      { kind: "repeat", role: "work", reps: [{ rep: 4, slot: 7 }], averagePowerW: 268 },
      {
        kind: "repeat",
        role: "rest",
        reps: [
          { rep: 1, slot: 2 },
          { rep: 2, slot: 4 },
          { rep: 3, slot: 6 },
        ],
        averagePowerW: 148,
      },
      { kind: "step", slot: 8 },
    ]);
    expect(laps.slots[7]).toEqual({
      firstStep: 7,
      lastStep: 7,
      plannedS: 480,
      done: {
        kind: "done",
        seconds: 370,
        averagePowerW: 268,
        powerReadingsMissing: false,
        averageHeartRateBpm: 150,
        length: { kind: "short", seconds: 110 },
        power: { kind: "in-band" },
      },
    });
    expect(laps.slots[8]).toEqual({
      firstStep: 8,
      lastStep: 9,
      plannedS: 960,
      done: {
        kind: "done",
        seconds: 660,
        averagePowerW: 140,
        powerReadingsMissing: false,
        averageHeartRateBpm: 150,
        length: { kind: "short", seconds: 300 },
        power: { kind: "not-judged" },
      },
    });
    expect(laps.slots[0]?.done).toMatchObject({
      length: { kind: "as-planned" },
      power: { kind: "not-judged" },
    });
    expect(steps(result).steps[1]).toEqual({
      part: "interval",
      seconds: 480,
      target: { kind: "range", low: 94, high: 99 },
      startS: 1_200,
      watts: { kind: "range", low: 265, high: 279 },
    });
    expect(steps(result).steps[0]?.watts).toEqual({ kind: "ramp", from: 149, to: 200 });
  });

  it("judges power on work steps only, from the nearest planned edge", () => {
    const ride = ridden([
      { seconds: 1_200, watts: 90 },
      { seconds: 480, watts: 259 },
      { seconds: 240, watts: 300 },
      { seconds: 480, watts: 290 },
      { seconds: 240, watts: 148 },
      { seconds: 480, watts: 260 },
      { seconds: 240, watts: 148 },
      { seconds: 480, watts: 284 },
      { seconds: 960, watts: 140 },
    ]);
    const laps = byLaps(detail({ laps: ride.laps, samples: ride.samples }));

    expect(laps.slots.map((slot) => (slot.done.kind === "done" ? slot.done.power : null))).toEqual([
      { kind: "not-judged" },
      { kind: "below", watts: 6 },
      { kind: "not-judged" },
      { kind: "above", watts: 11 },
      { kind: "not-judged" },
      { kind: "in-band" },
      { kind: "not-judged" },
      { kind: "in-band" },
      { kind: "not-judged" },
    ]);
    expect(laps.rows.filter((row) => row.kind === "repeat" && row.role === "work")).toEqual([
      { kind: "repeat", role: "work", reps: [{ rep: 1, slot: 1 }], averagePowerW: 259 },
      { kind: "repeat", role: "work", reps: [{ rep: 2, slot: 3 }], averagePowerW: 290 },
      {
        kind: "repeat",
        role: "work",
        reps: [
          { rep: 3, slot: 5 },
          { rep: 4, slot: 7 },
        ],
        averagePowerW: 272,
      },
    ]);
  });

  it("averages a lap's power over every recorded second, a second with no reading as 0 W", () => {
    const ride = recordedRide(BOARD_PARTS, {
      written: () => true,
      powered: (offset, lap) => lap !== 3 || offset >= 120,
    });
    const laps = byLaps(detail({ laps: ride.laps, samples: ride.samples }));

    expect(laps.slots[3]?.done).toMatchObject({
      seconds: 480,
      averagePowerW: 207,
      powerReadingsMissing: true,
      power: { kind: "below", watts: 58 },
    });
    expect(laps.slots[1]?.done).toMatchObject({
      averagePowerW: 274,
      powerReadingsMissing: false,
      power: { kind: "in-band" },
    });
    expect(laps.rows.filter((row) => row.kind === "repeat" && row.role === "work")).toEqual([
      { kind: "repeat", role: "work", reps: [{ rep: 1, slot: 1 }], averagePowerW: 274 },
      { kind: "repeat", role: "work", reps: [{ rep: 2, slot: 3 }], averagePowerW: 207 },
      { kind: "repeat", role: "work", reps: [{ rep: 3, slot: 5 }], averagePowerW: 279 },
      { kind: "repeat", role: "work", reps: [{ rep: 4, slot: 7 }], averagePowerW: 268 },
    ]);
  });

  it("says a lap's power readings are missing only when they lower its average", () => {
    const ride = recordedRide(BOARD_PARTS, {
      written: () => true,
      powered: (offset, lap) => (lap !== 3 && lap !== 8) || offset !== 100,
    });
    const laps = byLaps(detail({ laps: ride.laps, samples: ride.samples }));

    expect(laps.slots[3]?.done).toMatchObject({ averagePowerW: 275, powerReadingsMissing: true });
    expect(laps.slots[8]?.done).toMatchObject({ averagePowerW: 140, powerReadingsMissing: false });
    expect(laps.slots[5]?.done).toMatchObject({ averagePowerW: 279, powerReadingsMissing: false });
  });

  it("counts coasting at 0 W in a lap's average power", () => {
    const ride = ridden(BOARD_PARTS);
    const coasted = ride.samples.map((sample) =>
      sample.offsetS >= 1_680 && sample.offsetS < 1_740 ? { ...sample, power: 0 } : sample,
    );
    const laps = byLaps(detail({ laps: ride.laps, samples: coasted }));

    expect(laps.slots[2]?.done).toMatchObject({ seconds: 240, averagePowerW: 111 });
  });

  it("averages a lap's heart rate over the seconds that have a reading", () => {
    const ride = ridden(BOARD_PARTS);
    const strapDropped = ride.samples.map((sample) => {
      const offset = sample.offsetS - 1_680;
      if (offset < 0 || offset >= 240) return sample;
      return { ...sample, heartRate: offset < 120 ? 140 : offset < 180 ? null : 164 };
    });
    const laps = byLaps(detail({ laps: ride.laps, samples: strapDropped }));

    expect(laps.slots[2]?.done).toMatchObject({ averagePowerW: 148, averageHeartRateBpm: 148 });
  });

  it("gives a lap no power when none of its seconds has a reading", () => {
    const ride = recordedRide(BOARD_PARTS, {
      written: () => true,
      powered: (_offset, lap) => lap !== 3,
    });
    const laps = byLaps(detail({ laps: ride.laps, samples: ride.samples }));

    expect(laps.slots[3]?.done).toMatchObject({
      seconds: 480,
      averagePowerW: null,
      powerReadingsMissing: false,
      averageHeartRateBpm: 150,
      power: { kind: "not-judged" },
    });
  });

  it("holds a steady work step to 5% either side", () => {
    const content: PlanWorkoutContent = {
      version: 1,
      zone: "endurance",
      load: 40,
      why: "aerobic-base",
      blocks: [
        {
          kind: "step",
          step: { part: "main", seconds: 1_800, target: { kind: "steady", percent: 70 } },
        },
      ],
    };
    const judged = (watts: number) => {
      const ride = ridden([{ seconds: 1_800, watts }]);
      const laps = byLaps(
        detail({
          content,
          plannedS: 1_800,
          laps: ride.laps,
          samples: ride.samples,
        }),
      );
      return laps.slots[0]?.done.kind === "done" ? laps.slots[0].done.power : null;
    };

    expect(judged(206)).toEqual({ kind: "in-band" });
    expect(judged(188)).toEqual({ kind: "in-band" });
    expect(judged(187)).toEqual({ kind: "below", watts: 10 });
    expect(judged(207)).toEqual({ kind: "above", watts: 10 });
  });

  it("splits off a recovery that is off and keeps the rest in one row", () => {
    const ride = ridden([
      { seconds: 1_200, watts: 176 },
      { seconds: 480, watts: 274 },
      { seconds: 240, watts: 148 },
      { seconds: 480, watts: 276 },
      { seconds: 330, watts: 148 },
      { seconds: 480, watts: 279 },
      { seconds: 240, watts: 148 },
      { seconds: 480, watts: 270 },
      { seconds: 240, watts: 148 },
      { seconds: 720, watts: 140 },
    ]);
    const laps = byLaps(detail({ laps: ride.laps, samples: ride.samples }));

    expect(laps.rows.filter((row) => row.kind === "repeat" && row.role === "rest")).toEqual([
      {
        kind: "repeat",
        role: "rest",
        reps: [
          { rep: 1, slot: 2 },
          { rep: 3, slot: 6 },
          { rep: 4, slot: 8 },
        ],
        averagePowerW: 148,
      },
      { kind: "repeat", role: "rest", reps: [{ rep: 2, slot: 4 }], averagePowerW: 148 },
    ]);
    expect(laps.slots[4]?.done).toMatchObject({ length: { kind: "long", seconds: 90 } });
    expect(laps.rows.at(-1)).toEqual({ kind: "step", slot: 9 });
  });

  it("marks every step after an early stop as not done", () => {
    const afterRep2 = alignmentOf(AS_PLANNED.slice(0, 4));
    const afterRep4 = alignmentOf(AS_PLANNED.slice(0, 8));
    if (afterRep2.kind !== "laps" || afterRep4.kind !== "laps") throw new Error("Expected laps");

    expect(spans(afterRep2)).toEqual([
      [0, 0, "done"],
      [1, 1, "done"],
      [2, 2, "done"],
      [3, 3, "done"],
      [4, 4, "not-done"],
      [5, 5, "not-done"],
      [6, 6, "not-done"],
      [7, 7, "not-done"],
      [8, 8, "not-done"],
      [9, 9, "not-done"],
    ]);
    expect(afterRep2.slots[9]).toEqual({
      firstStep: 9,
      lastStep: 9,
      plannedS: 720,
      done: { kind: "not-done" },
    });
    expect(afterRep2.rows).toEqual([
      { kind: "step", slot: 0 },
      {
        kind: "repeat",
        role: "work",
        reps: [
          { rep: 1, slot: 1 },
          { rep: 2, slot: 3 },
        ],
        averagePowerW: 275,
      },
      { kind: "repeat", role: "work", reps: [{ rep: 3, slot: 5 }], averagePowerW: null },
      { kind: "repeat", role: "work", reps: [{ rep: 4, slot: 7 }], averagePowerW: null },
      { kind: "repeat", role: "rest", reps: [{ rep: 1, slot: 2 }], averagePowerW: 148 },
      { kind: "repeat", role: "rest", reps: [{ rep: 2, slot: 4 }], averagePowerW: null },
      { kind: "repeat", role: "rest", reps: [{ rep: 3, slot: 6 }], averagePowerW: null },
      { kind: "repeat", role: "rest", reps: [{ rep: 4, slot: 8 }], averagePowerW: null },
      { kind: "step", slot: 9 },
    ]);
    expect(afterRep4.rows).toEqual([
      { kind: "step", slot: 0 },
      {
        kind: "repeat",
        role: "work",
        reps: [
          { rep: 1, slot: 1 },
          { rep: 2, slot: 3 },
          { rep: 3, slot: 5 },
          { rep: 4, slot: 7 },
        ],
        averagePowerW: 275,
      },
      {
        kind: "repeat",
        role: "rest",
        reps: [
          { rep: 1, slot: 2 },
          { rep: 2, slot: 4 },
          { rep: 3, slot: 6 },
        ],
        averagePowerW: 148,
      },
      { kind: "repeat", role: "rest", reps: [{ rep: 4, slot: 8 }], averagePowerW: null },
      { kind: "step", slot: 9 },
    ]);
  });

  it("lets the last lap before an early stop be any shorter length", () => {
    const alignment = alignmentOf([
      { seconds: 1_200, watts: 176 },
      { seconds: 30, watts: 250 },
    ]);
    if (alignment.kind !== "laps") throw new Error("Expected laps");

    expect(alignment.slots[1]?.done).toMatchObject({
      seconds: 30,
      length: { kind: "short", seconds: 450 },
    });
    expect(alignment.slots.slice(2).every((slot) => slot.done.kind === "not-done")).toBe(true);
  });

  it("reads an empty lap as a step not done", () => {
    const alignment = alignmentOf([...AS_PLANNED.slice(0, 9), { seconds: 0, watts: null }]);
    if (alignment.kind !== "laps") throw new Error("Expected laps");

    expect(alignment.slots[9]?.done).toEqual({ kind: "not-done" });
  });

  it("counts a lap after the plan only when the plan's laps add up to the plan", () => {
    const spinHome = { seconds: 300, watts: 110 };
    const finished = alignmentOf([...AS_PLANNED, spinHome]);
    const foldedFinished = alignmentOf([
      ...AS_PLANNED.slice(0, 8),
      { seconds: 960, watts: 140 },
      spinHome,
    ]);
    const foldedShort = alignmentOf([...BOARD_PARTS, spinHome]);
    if (finished.kind !== "laps" || foldedFinished.kind !== "laps")
      throw new Error("Expected laps");

    expect(finished.slots).toHaveLength(10);
    expect(finished.slots[9]?.done).toMatchObject({ seconds: 720, length: { kind: "as-planned" } });
    expect(spans(foldedFinished).at(-1)).toEqual([8, 9, "done"]);
    expect(foldedFinished.slots).toHaveLength(9);
    expect(foldedShort).toMatchObject({ kind: "time", reason: "laps-dont-match" });
  });

  it("reads a ride that stops right after the last rest as an early stop, not a fold", () => {
    const alignment = alignmentOf(AS_PLANNED.slice(0, 9));
    if (alignment.kind !== "laps") throw new Error("Expected laps");

    expect(spans(alignment).slice(-2)).toEqual([
      [8, 8, "done"],
      [9, 9, "not-done"],
    ]);
    expect(alignment.slots[8]?.done).toMatchObject({
      seconds: 240,
      length: { kind: "as-planned" },
    });
  });

  it("folds the last rest into the cool-down when the last lap is as close to both or closer", () => {
    const fourReps = AS_PLANNED.slice(0, 8);
    const noCoolDownLap = alignmentOf([...fourReps, { seconds: 960, watts: 140 }]);
    const halfWay = alignmentOf([...fourReps, { seconds: 600, watts: 140 }]);
    if (noCoolDownLap.kind !== "laps" || halfWay.kind !== "laps") throw new Error("Expected laps");

    expect(spans(noCoolDownLap).at(-1)).toEqual([8, 9, "done"]);
    expect(spans(halfWay).at(-1)).toEqual([8, 9, "done"]);
  });

  it("tries only the closer of the fold and the early stop", () => {
    expect(alignmentOf([...AS_PLANNED.slice(0, 8), { seconds: 400, watts: 140 }])).toMatchObject({
      kind: "time",
      reason: "laps-dont-match",
    });
  });

  it("counts an early stop only when the ride is short of the plan", () => {
    const endurance = steadyWorkout([
      ["warm-up", 600],
      ["main", 2_400],
      ["cool-down", 600],
    ]);

    expect(readingOf(endurance, [600, 3_000])).toBe("time/laps-dont-match");
    expect(readingOf(endurance, [600, 1_800])).toEqual([
      [0, 0, "done"],
      [1, 1, "done"],
      [2, 2, "not-done"],
    ]);
  });

  it("never lines up three or more laps all one length but the last unless each is as planned", () => {
    const hard25 = intervalWorkout(2, [360, 240, 180, 300]);
    const hard35 = intervalWorkout(3, [480, 240, 180, 360]);
    const endurance40 = steadyWorkout([
      ["warm-up", 600],
      ["main", 1_320],
      ["cool-down", 480],
    ]);
    const threeTimesTen = steadyWorkout([
      ["warm-up", 600],
      ["main", 600],
      ["cool-down", 600],
    ]);

    expect([
      readingOf(endurance40, [900, 900, 600]),
      readingOf(hard25, [240, 240, 240, 240, 240, 240, 60]),
      readingOf(hard25, [300, 300, 150]),
    ]).toEqual(Array(3).fill("time/laps-dont-match"));
    expect(readingOf(threeTimesTen, [600, 600, 600])).toEqual([
      [0, 0, "done"],
      [1, 1, "done"],
      [2, 2, "done"],
    ]);
    expect(readingOf(hard35, [480, 240, 180, 240, 180, 240, 180, 360])).toHaveLength(8);
    expect(readingOf(hard35, [480, 240, 180, 240, 180, 120])).toHaveLength(8);
  });

  it("counts laps within 4 s of each other as one length", () => {
    const threeTimesTen = steadyWorkout([
      ["warm-up", 600],
      ["main", 600],
      ["cool-down", 600],
    ]);

    expect(readingOf(THRESHOLD_4X8, [603, 600, 237])).toBe("time/laps-dont-match");
    expect(readingOf(threeTimesTen, [602, 598, 600])).toHaveLength(3);
  });

  it.each([
    { pattern: "rests 60 s long", workS: 480, restS: 300, rest: { kind: "long", seconds: 60 } },
    { pattern: "rests 60 s short", workS: 480, restS: 180, rest: { kind: "short", seconds: 60 } },
    { pattern: "reps 15% short", workS: 408, restS: 240, work: { kind: "short", seconds: 72 } },
    { pattern: "reps 15% long", workS: 552, restS: 240, work: { kind: "long", seconds: 72 } },
  ])("lines up a ride with $pattern", ({ workS, restS, work, rest }) => {
    const laps = [1_200, ...Array.from({ length: 4 }, () => [workS, restS]).flat(), 720];
    const alignment = alignmentOf(laps.map((seconds) => ({ seconds, watts: null })));
    const asPlanned = { kind: "as-planned" };
    const rep = [work ?? asPlanned, rest ?? asPlanned];

    expect(
      alignment.kind === "laps"
        ? alignment.slots.map((slot) => (slot.done.kind === "done" ? slot.done.length : null))
        : alignment.reason,
    ).toEqual([asPlanned, ...rep, ...rep, ...rep, ...rep, asPlanned]);
  });

  it("never lines up a ride that missed the lap press after the warm-up", () => {
    const hard35 = intervalWorkout(3, [480, 240, 180, 360]);

    expect([
      readingOf(hard35, [720, 180, 240, 180, 240, 180, 360]),
      readingOf(hard35, [720, 180, 240, 180, 150]),
      readingOf(hard35, [720, 180, 240, 180, 240, 180, 180]),
    ]).toEqual(Array(3).fill("time/laps-dont-match"));
  });

  it("lines up a warm-up one rep long when the laps after it follow the plan", () => {
    const hard35 = intervalWorkout(3, [480, 240, 180, 360]);

    expect(readingOf(hard35, [720, 240, 180, 240, 180, 240, 180, 360])).toEqual(
      Array.from({ length: 8 }, (_, step) => [step, step, "done"]),
    );
    expect(readingOf(hard35, [720, 240, 180, 240, 180, 240, 540])).toEqual([
      ...Array.from({ length: 6 }, (_, step) => [step, step, "done"]),
      [6, 7, "done"],
    ]);
  });

  it("lines up a warm-up one rep long when every rep after it is off by one amount", () => {
    const laps = [1_680, ...Array.from({ length: 4 }, () => [408, 240]).flat(), 720];
    const alignment = alignmentOf(laps.map((seconds) => ({ seconds, watts: null })));
    const asPlanned = { kind: "as-planned" };
    const rep = [{ kind: "short", seconds: 72 }, asPlanned];

    expect(
      alignment.kind === "laps"
        ? alignment.slots.map((slot) => (slot.done.kind === "done" ? slot.done.length : null))
        : alignment.reason,
    ).toEqual([{ kind: "long", seconds: 480 }, ...rep, ...rep, ...rep, ...rep, asPlanned]);
  });

  it("lines up a warm-up one rep long whenever there is a lap for every step", () => {
    const hard35 = intervalWorkout(3, [480, 240, 180, 360]);
    const laps = [690, 180, 120, 180, 120, 180, 120, 360];
    const alignment = alignmentOf(
      laps.map((seconds) => ({ seconds, watts: null })),
      hard35,
    );

    expect(
      alignment.kind === "laps"
        ? alignment.slots.map((slot) => (slot.done.kind === "done" ? slot.done.length : null))
        : alignment.reason,
    ).toEqual([
      { kind: "long", seconds: 210 },
      ...Array(6).fill({ kind: "short", seconds: 60 }),
      { kind: "as-planned" },
    ]);
  });

  it("keeps the whole-ride comparison when a ride ends inside its last step", () => {
    const easy = steadyWorkout([
      ["warm-up", 300],
      ["main", 3_300],
    ]);

    expect(readingOf(easy, [300, 1_650])).toBe("time/laps-dont-match");
  });

  it("never lines automatic 5-minute or 1 km laps up with the steps", () => {
    const plans = [
      { content: THRESHOLD_4X8, plannedS: 4_800, steps: 10 },
      { content: ENDURANCE_2H30, plannedS: 9_000, steps: 3 },
    ];
    const results = plans.flatMap(({ content, plannedS, steps: stepCount }) =>
      [300, 120].flatMap((lapS) =>
        [
          ...Array.from({ length: stepCount + 1 }, (_, index) => (index + 2) * lapS),
          plannedS,
          plannedS + lapS,
        ].map((rideS) => {
          const result = steps(
            detail({
              content,
              plannedS,
              ride: { seconds: rideS, load: 50, averagePowerW: 200 },
              laps: autoLaps(rideS, lapS),
              samples: null,
            }),
          );
          return { plannedS, lapS, rideS, alignedBy: result.alignedBy };
        }),
      ),
    );

    expect(results.filter((result) => result.alignedBy.kind === "laps")).toEqual([]);
    expect(results).toHaveLength(38);
  });

  it("stops a long step's line at the end of its planned slot", () => {
    const ride = ridden([
      { seconds: 1_200, watts: 176 },
      { seconds: 560, watts: 274 },
      { seconds: 240, watts: 148 },
      { seconds: 480, watts: 276 },
      { seconds: 240, watts: 148 },
      { seconds: 480, watts: 279 },
      { seconds: 240, watts: 148 },
      { seconds: 480, watts: 270 },
      { seconds: 960, watts: 140 },
    ]);
    const laps = byLaps(detail({ laps: ride.laps, samples: ride.samples }));
    if (laps.chart.kind !== "power") throw new Error("Expected a chart");
    const rep = laps.chart.segments[1];

    expect(laps.slots[1]?.done).toMatchObject({
      seconds: 560,
      length: { kind: "long", seconds: 80 },
    });
    expect(rep?.firstStep).toBe(1);
    expect(Math.max(...(rep?.points ?? []).map(([offset]) => offset))).toBeLessThan(480);
  });

  it("ends a lap's line at the timer length the table reports when the ride paused in the lap", () => {
    const rep4 = (pause: {
      readonly lap: number;
      readonly afterS: number;
      readonly seconds: number;
    }) => {
      const ride = pausedRide(BOARD_PARTS, pause);
      const alignment = byLaps(detail({ laps: ride.laps, samples: ride.samples }));
      if (alignment.chart.kind !== "power") throw new Error("Expected a chart");
      return {
        done: alignment.slots[7]?.done,
        points: alignment.chart.segments.find((segment) => segment.firstStep === 7)?.points ?? [],
      };
    };
    const atTheEnd = rep4({ lap: 7, afterS: 370, seconds: 110 });
    const inTheMiddle = rep4({ lap: 7, afterS: 200, seconds: 110 });

    for (const { done, points } of [atTheEnd, inTheMiddle]) {
      expect(done).toMatchObject({ seconds: 370, length: { kind: "short", seconds: 110 } });
      expect(Math.max(...points.map(([offset]) => offset))).toBeLessThan(370);
      expect(Math.max(...points.map(([offset]) => offset))).toBeGreaterThan(340);
      expect(points.every(([, watts]) => watts === 268)).toBe(true);
    }
  });

  it("ends each lap's line within one recording gap of its timer length at any rate", () => {
    const rep2Gap = (offset: number, lap: number) => lap !== 3 || offset < 200 || offset >= 260;
    const recordings: Readonly<Record<string, Recording>> = {
      "every 2 s": { written: (offset) => offset % 2 === 0 },
      "every 1 to 8 s": { written: (offset) => SMART_OFFSETS.has(offset) },
      "60 s with no records while the timer runs": { written: rep2Gap },
      "60 s with no power": { written: () => true, powered: rep2Gap },
    };
    const lineEnds = Object.entries(recordings).map(([name, recording]) => {
      const ride = recordedRide(BOARD_PARTS, recording);
      const alignment = byLaps(detail({ laps: ride.laps, samples: ride.samples }));
      const chart = alignment.chart;
      if (chart.kind !== "power") throw new Error("Expected a chart");
      const bucketS = chart.segments[0]?.points[1]?.[0] ?? 0;
      const shortS = chart.segments.map((segment, index) => {
        const done = alignment.slots[index]?.done;
        const plannedS = alignment.slots[index]?.plannedS ?? 0;
        const endS = done?.kind === "done" ? Math.min(done.seconds, plannedS) : 0;
        const powered = segment.points.filter(([, watts]) => watts !== null);
        const lastS = Math.max(...powered.map(([offset]) => offset));
        return endS - Math.min(endS, lastS + bucketS);
      });
      return [
        name,
        Math.max(...shortS) <= Math.max(...SMART_GAPS),
        chart.segments[1]?.points.every(([, watts]) => watts === 274),
      ];
    });

    expect(lineEnds).toEqual(Object.keys(recordings).map((name) => [name, true, true]));
  });

  it("draws the power that was recorded and breaks the line where a lap has no reading", () => {
    const ride = recordedRide(BOARD_PARTS, {
      written: () => true,
      powered: (offset, lap) => lap !== 3 || offset < 200 || offset >= 260,
    });
    const alignment = byLaps(detail({ laps: ride.laps, samples: ride.samples }));
    if (alignment.chart.kind !== "power") throw new Error("Expected a chart");
    const points = alignment.chart.segments[3]?.points ?? [];

    expect(points.filter(([, watts]) => watts === null).length).toBeGreaterThan(0);
    expect(points.every(([, watts]) => watts === null || watts === 276)).toBe(true);
    expect(alignment.slots[3]?.done).toMatchObject({ averagePowerW: 242 });
  });

  it("keeps one point per step up to 300 steps and draws no chart past that", () => {
    const run = (blocks: readonly number[]) => {
      const content = microIntervals(blocks);
      const ride = ridden(
        content.blocks.flatMap((block) =>
          block.kind === "repeat"
            ? Array.from({ length: block.times * 2 }, (_, index) => ({
                seconds: 30,
                watts: index % 2 === 0 ? 320 : 140,
              }))
            : [],
        ),
      );
      const plannedS = ride.laps.length * 30;
      const result = steps(
        detail({
          content,
          plannedS,
          ride: { seconds: plannedS, load: 150, averagePowerW: 230 },
          laps: ride.laps,
          samples: ride.samples,
        }),
      );
      return { result, alignment: byLaps(result) };
    };
    const atTheCap = run([20, 20, 20, 20, 20, 20, 20, 10]);
    const pastTheCap = run([20, 20, 20, 20, 20, 20, 20, 20]);
    if (atTheCap.alignment.chart.kind !== "power") throw new Error("Expected a chart");

    expect(atTheCap.result.steps).toHaveLength(300);
    expect(atTheCap.alignment.chart.segments).toHaveLength(300);
    expect(atTheCap.alignment.chart.segments.every((segment) => segment.points.length === 1)).toBe(
      true,
    );
    expect(pastTheCap.result.steps).toHaveLength(320);
    expect(pastTheCap.alignment.chart).toEqual({ kind: "none", reason: "too-many-steps" });
    expect(JSON.stringify(pastTheCap.result).length).toBeLessThan(
      JSON.stringify(atTheCap.result).length * 1.1,
    );
  });

  it("keeps the series to 300 points with each segment starting on its step's boundary", () => {
    const result = detail({
      laps: BOARD_RIDE.laps,
      samples: BOARD_RIDE.samples,
    });
    const chart = byLaps(result).chart;
    if (chart.kind !== "power") throw new Error("Expected a chart");
    const points = chart.segments.flatMap((segment) => segment.points);

    expect(points.length).toBeLessThanOrEqual(PLAN_CALENDAR_SERIES_POINTS);
    expect(points.length).toBeGreaterThan(PLAN_CALENDAR_SERIES_POINTS / 2);
    expect(chart.segments.map((segment) => [segment.firstStep, segment.lastStep])).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 4],
      [5, 5],
      [6, 6],
      [7, 7],
      [8, 9],
    ]);
    expect(chart.segments.every((segment) => segment.points[0]?.[0] === 0)).toBe(true);
    expect(chart.segments[1]?.points.every(([, watts]) => watts === 274)).toBe(true);
  });

  it("lines the series up by time from the start when the laps don't match", () => {
    const result = detail({
      laps: [
        { startS: 0, elapsedS: 2_220, timerS: 2_220 },
        { startS: 2_220, elapsedS: 2_220, timerS: 2_220 },
      ],
      samples: BOARD_RIDE.samples,
    });
    const alignment = steps(result).alignedBy;

    expect(alignment.kind).toBe("time");
    if (alignment.kind !== "time" || alignment.chart.kind !== "power")
      throw new Error("Expected time");
    expect(alignment.reason).toBe("laps-dont-match");
    const planned = steps(result).steps;
    expect(alignment.chart.segments.map((segment) => segment.firstStep)).toEqual(
      planned.map((_, index) => index),
    );
    expect(alignment.chart.segments[1]?.points[0]).toEqual([0, 274]);
    expect(
      alignment.chart.segments.flatMap((segment) => segment.points).length,
    ).toBeLessThanOrEqual(PLAN_CALENDAR_SERIES_POINTS);
  });

  it("judges length only and draws no chart when the ride's FTP is unknown", () => {
    const result = detail({
      ftpWatts: null,
      laps: BOARD_RIDE.laps,
      samples: BOARD_RIDE.samples,
    });
    const laps = byLaps(result);

    expect(steps(result).ftpWatts).toBeNull();
    expect(steps(result).steps.every((step) => step.watts === null)).toBe(true);
    expect(laps.slots[1]?.done).toMatchObject({
      averagePowerW: 274,
      power: { kind: "not-judged" },
    });
    expect(laps.chart).toEqual({ kind: "none", reason: "no-ftp" });
  });

  it("judges an FTP test's all-out step on length only, with no planned watts", () => {
    const ride = ridden([
      { seconds: 840, watts: 150 },
      { seconds: 1_080, watts: 291 },
      { seconds: 900, watts: 120 },
    ]);
    const result = detail({
      content: FTP_TEST,
      plannedS: null,
      laps: ride.laps,
      samples: ride.samples,
    });

    expect(steps(result).steps.map((step) => step.watts)).toEqual([
      { kind: "ramp", from: 127, to: 183 },
      null,
      { kind: "steady", watts: 127 },
    ]);
    expect(byLaps(result).slots[1]?.done).toEqual({
      kind: "done",
      seconds: 1_080,
      averagePowerW: 291,
      powerReadingsMissing: false,
      averageHeartRateBpm: 150,
      length: { kind: "short", seconds: 120 },
      power: { kind: "not-judged" },
    });
  });

  it("gives an FTP test no heart-rate comparison", () => {
    const ride = ridden([840, 1_200, 900].map((seconds) => ({ seconds, watts: null })));
    const result = detail({
      content: FTP_TEST,
      plannedS: null,
      ride: { seconds: 2_940, load: 70, averagePowerW: null },
      laps: ride.laps,
      samples: ride.samples,
      heartRateZoneSeconds: [300, 600, 900, 600, 540],
    });

    expect(steps(result).heartRate).toBeNull();
  });

  it("compares heart-rate zone time when the ride has no power", () => {
    const ride = ridden(BOARD_RIDE.laps.map((lap) => ({ seconds: lap.elapsedS, watts: null })));
    const result = detail({
      ride: { seconds: 4_440, load: 80, averagePowerW: null },
      laps: ride.laps,
      samples: ride.samples,
      heartRateZoneSeconds: [600, 1_200, 1_800, 840, 0, 0, 0],
    });

    expect(steps(result).heartRate).toEqual({ fromZone: 3, toZone: 4, percent: 59 });
    expect(byLaps(result).chart).toEqual({ kind: "none", reason: "no-power" });
    expect(
      steps(
        detail({
          laps: BOARD_RIDE.laps,
          samples: BOARD_RIDE.samples,
          heartRateZoneSeconds: [600, 1_200, 1_800, 840, 0],
        }),
      ).heartRate,
    ).toBeNull();
  });

  it("reports no power, not no FTP, for a heart-rate-only ride with an unknown FTP", () => {
    const ride = ridden(BOARD_PARTS.map((part) => ({ seconds: part.seconds, watts: null })));
    const result = detail({
      ftpWatts: null,
      ride: { seconds: 4_440, load: 80, averagePowerW: null },
      laps: ride.laps,
      samples: ride.samples,
      heartRateZoneSeconds: [600, 1_200, 1_800, 840, 0],
    });

    expect(byLaps(result).chart).toEqual({ kind: "none", reason: "no-power" });
    expect(steps(result).heartRate).toEqual({ fromZone: 3, toZone: 4, percent: 59 });
  });

  it("returns the planned length only for a workout with no content", () => {
    expect(detail({ content: undefined, plannedS: 3_600, laps: [], samples: null })).toEqual({
      kind: "no-steps",
      planWorkoutId: WORKOUT,
      whole: {
        plannedS: 3_600,
        plannedLoad: null,
        doneS: 4_440,
        doneLoad: 96,
        doneAveragePowerW: 214,
        length: { kind: "long", seconds: 840 },
      },
    });
  });

  it("reads a ride confirmed to an event as a race, with its role and its power by the hour", () => {
    const samples = Array.from({ length: 2 * 3_600 + 30 * 60 }, (_, offsetS) => ({
      offsetS,
      power: offsetS < 3_600 ? 216 : 180,
      heartRate: null,
    }));
    expect(
      detail({
        race: "important",
        content: undefined,
        plannedS: 2_700,
        ftpWatts: 288,
        ride: { seconds: 9_000, load: 160, averagePowerW: 199 },
        laps: [],
        samples,
      }),
    ).toEqual({
      kind: "race",
      planWorkoutId: WORKOUT,
      role: "important",
      whole: {
        plannedS: 2_700,
        plannedLoad: null,
        doneS: 9_000,
        doneLoad: 160,
        doneAveragePowerW: 199,
        length: { kind: "long", seconds: 6_300 },
      },
      power: {
        bar: "hour",
        unit: "percent-of-ftp",
        bars: [
          { startS: 0, endS: 3_600, value: 75 },
          { startS: 3_600, endS: 7_200, value: 63 },
          { startS: 7_200, endS: 9_000, value: 63 },
        ],
      },
    });
    expect(detail({ race: "goal", content: undefined, laps: [], samples: null })).toMatchObject({
      kind: "race",
      role: "goal",
      power: null,
    });
  });

  it("compares the whole ride by time while the file's laps are read, or after the read failed", () => {
    const reading = steps(detail({ laps: { kind: "reading" }, samples: BOARD_RIDE.samples }));
    const failed = steps(detail({ laps: { kind: "failed" }, samples: BOARD_RIDE.samples }));
    const read = steps(detail({ laps: BOARD_RIDE.laps, samples: BOARD_RIDE.samples }));

    expect(reading.alignedBy).toMatchObject({ kind: "time", reason: "reading" });
    expect(failed.alignedBy).toMatchObject({ kind: "time", reason: "failed" });
    expect(reading.alignedBy.chart.kind).toBe("power");
    expect(reading.whole).toEqual(read.whole);
    expect([reading.lapsReadAtMs, failed.lapsReadAtMs, read.lapsReadAtMs]).toEqual([
      null,
      null,
      READ_AT_MS,
    ]);
  });

  it("says the file has one lap when that one lap covers the whole ride", () => {
    const result = steps(
      detail({
        laps: [{ startS: 0, elapsedS: 4_440, timerS: 4_440 }],
        samples: BOARD_RIDE.samples,
      }),
    );

    expect(result.alignedBy).toMatchObject({ kind: "time", reason: "one-lap" });
    expect(result.alignedBy.chart.kind).toBe("power");
  });

  it("says there are no laps when the file has none", () => {
    const result = steps(detail({ laps: [], samples: BOARD_RIDE.samples }));

    expect(result.alignedBy).toMatchObject({ kind: "time", reason: "no-laps" });
    expect(result.lapsReadAtMs).toBe(READ_AT_MS);
  });

  it("says the ride has no original file apart from a file with no laps, and keeps the read time", () => {
    const result = steps(
      detail({ laps: { kind: "no-file", readAtMs: READ_AT_MS }, samples: BOARD_RIDE.samples }),
    );

    expect(result.alignedBy).toMatchObject({ kind: "time", reason: "no-file" });
    expect(result.lapsReadAtMs).toBe(READ_AT_MS);
  });

  it("keeps no read time for laps that came with the ride's own file", () => {
    const result = steps(
      detail({
        laps: { kind: "read", laps: BOARD_RIDE.laps, readAtMs: null },
        samples: BOARD_RIDE.samples,
      }),
    );

    expect(result.alignedBy.kind).toBe("laps");
    expect(result.lapsReadAtMs).toBeNull();
  });
});
