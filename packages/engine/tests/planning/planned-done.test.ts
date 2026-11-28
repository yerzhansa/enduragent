import { describe, expect, it } from "vitest";
import {
  PLAN_CALENDAR_SERIES_POINTS,
  PlanCalendarRidePlanDetailSchema,
  type PlanWorkoutContent,
} from "@enduragent/coach-contract";
import {
  ridePlanDetail,
  type RideLap,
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

function detail(overrides: Partial<RidePlanInput> & Pick<RidePlanInput, "laps" | "samples">) {
  return PlanCalendarRidePlanDetailSchema.parse(
    ridePlanDetail({
      planWorkoutId: WORKOUT,
      plannedS: 4_800,
      content: THRESHOLD_4X8,
      ftpWatts: 282,
      ride: { seconds: 4_440, load: 96, averagePowerW: 214 },
      heartRateZoneSeconds: null,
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

const BOARD_RIDE = ridden([
  { seconds: 1_200, watts: 176 },
  { seconds: 480, watts: 274 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 276 },
  { seconds: 240, watts: 148 },
  { seconds: 480, watts: 279 },
  { seconds: 240, watts: 148 },
  { seconds: 370, watts: 268 },
  { seconds: 660, watts: 140 },
]);

describe("planned against done for one ride", () => {
  it("reproduces the board's rows when the last rest folds into the cool-down", () => {
    const result = detail({
      laps: { kind: "placed", laps: BOARD_RIDE.laps },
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
    const laps = byLaps(
      detail({ laps: { kind: "placed", laps: ride.laps }, samples: ride.samples }),
    );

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
          laps: { kind: "placed", laps: ride.laps },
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
    const laps = byLaps(
      detail({ laps: { kind: "placed", laps: ride.laps }, samples: ride.samples }),
    );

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

  it("marks a step the ride never reached as not done and ignores laps after the plan", () => {
    const ride = ridden([
      { seconds: 1_200, watts: 176 },
      { seconds: 480, watts: 274 },
      { seconds: 240, watts: 148 },
      { seconds: 480, watts: 276 },
      { seconds: 240, watts: 148 },
      { seconds: 480, watts: 279 },
      { seconds: 240, watts: 148 },
      { seconds: 480, watts: 270 },
      { seconds: 240, watts: 148 },
      { seconds: 0, watts: null },
      { seconds: 900, watts: 120 },
    ]);
    const laps = byLaps(
      detail({ laps: { kind: "placed", laps: ride.laps }, samples: ride.samples }),
    );

    expect(laps.slots).toHaveLength(10);
    expect(laps.slots[9]).toEqual({
      firstStep: 9,
      lastStep: 9,
      plannedS: 720,
      done: { kind: "not-done" },
    });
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
    const laps = byLaps(
      detail({ laps: { kind: "placed", laps: ride.laps }, samples: ride.samples }),
    );
    if (laps.chart.kind !== "power") throw new Error("Expected a chart");
    const rep = laps.chart.segments[1];

    expect(laps.slots[1]?.done).toMatchObject({
      seconds: 560,
      length: { kind: "long", seconds: 80 },
    });
    expect(rep?.firstStep).toBe(1);
    expect(Math.max(...(rep?.points ?? []).map(([offset]) => offset))).toBeLessThan(480);
  });

  it("keeps the series to 300 points with each segment starting on its step's boundary", () => {
    const result = detail({
      laps: { kind: "placed", laps: BOARD_RIDE.laps },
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
      laps: { kind: "placed", laps: [{ startS: 0, elapsedS: 4_440, timerS: 4_440 }] },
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
      laps: { kind: "placed", laps: BOARD_RIDE.laps },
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

  it("compares heart-rate zone time when the ride has no power", () => {
    const ride = ridden(BOARD_RIDE.laps.map((lap) => ({ seconds: lap.elapsedS, watts: null })));
    const result = detail({
      ride: { seconds: 4_440, load: 80, averagePowerW: null },
      laps: { kind: "placed", laps: ride.laps },
      samples: ride.samples,
      heartRateZoneSeconds: [600, 1_200, 1_800, 840, 0, 0, 0],
    });

    expect(steps(result).heartRate).toEqual({ fromZone: 3, toZone: 4, percent: 59 });
    expect(byLaps(result).chart).toEqual({ kind: "none", reason: "no-power" });
    expect(
      steps(
        detail({
          laps: { kind: "placed", laps: BOARD_RIDE.laps },
          samples: BOARD_RIDE.samples,
          heartRateZoneSeconds: [600, 1_200, 1_800, 840, 0],
        }),
      ).heartRate,
    ).toBeNull();
  });

  it("returns the planned length only for a workout with no content", () => {
    expect(
      detail({ content: undefined, plannedS: 3_600, laps: { kind: "unplaced" }, samples: null }),
    ).toEqual({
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
});
