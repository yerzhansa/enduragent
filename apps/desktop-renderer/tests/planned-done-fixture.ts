import {
  PlanCalendarRidePlanDetailSchema,
  type PlanCalendarLapSlot,
  type PlanCalendarPlannedDoneRow,
  type PlanCalendarPlannedStep,
  type PlanCalendarRideAlignment,
  type PlanCalendarRideChart,
  type PlanCalendarRidePlanDetail,
  type PlanCalendarWholeRide,
  type PlanWorkoutStep,
} from "@enduragent/coach-contract";
import { workoutId } from "./activity-review-fixture";

export const FTP = 268;

type StepsDetail = Extract<PlanCalendarRidePlanDetail, { kind: "steps" }>;
type Done = PlanCalendarLapSlot["done"];

const watts = (percent: number, ftp: number) => Math.round((ftp * percent) / 100);

export function plannedSteps(
  steps: readonly PlanWorkoutStep[],
  ftp: number | null,
): PlanCalendarPlannedStep[] {
  let startS = 0;
  return steps.map((step) => {
    const target = step.target;
    const planned: PlanCalendarPlannedStep = {
      ...step,
      startS,
      watts:
        ftp === null
          ? null
          : target.kind === "steady"
            ? { kind: "steady", watts: watts(target.percent, ftp) }
            : target.kind === "range"
              ? { kind: "range", low: watts(target.low, ftp), high: watts(target.high, ftp) }
              : target.kind === "ramp"
                ? { kind: "ramp", from: watts(target.from, ftp), to: watts(target.to, ftp) }
                : null,
    };
    startS += step.seconds;
    return planned;
  });
}

export function repeats(
  times: number,
  work: PlanWorkoutStep,
  rest: PlanWorkoutStep,
): PlanWorkoutStep[] {
  return Array.from({ length: times }, () => [work, rest]).flat();
}

export const WARM_UP_RAMP: PlanWorkoutStep = {
  part: "warm-up",
  seconds: 1_200,
  target: { kind: "ramp", from: 55, to: 75 },
};
export const WORK_8: PlanWorkoutStep = {
  part: "interval",
  seconds: 480,
  target: { kind: "range", low: 94, high: 99 },
};
export const REST_4: PlanWorkoutStep = {
  part: "recovery",
  seconds: 240,
  target: { kind: "steady", percent: 50 },
};
export const COOL_DOWN_12: PlanWorkoutStep = {
  part: "cool-down",
  seconds: 720,
  target: { kind: "steady", percent: 45 },
};

export const THRESHOLD_4X8: readonly PlanWorkoutStep[] = [
  WARM_UP_RAMP,
  ...repeats(4, WORK_8, REST_4),
  COOL_DOWN_12,
];

export function done(
  seconds: number,
  averagePowerW: number | null,
  patch: Partial<Extract<Done, { kind: "done" }>> = {},
): Done {
  return {
    kind: "done",
    seconds,
    averagePowerW,
    powerReadingsMissing: false,
    averageHeartRateBpm: null,
    length: { kind: "as-planned" },
    power: { kind: "not-judged" },
    ...patch,
  };
}

export function slot(
  firstStep: number,
  plannedS: number,
  slotDone: Done,
  lastStep = firstStep,
): PlanCalendarLapSlot {
  return { firstStep, lastStep, plannedS, done: slotDone };
}

export const NOT_DONE: Done = { kind: "not-done" };
export const IN_BAND = { power: { kind: "in-band" } } as const;

export function wholeRide(patch: Partial<PlanCalendarWholeRide> = {}): PlanCalendarWholeRide {
  return {
    plannedS: 4_800,
    plannedLoad: 104,
    doneS: 4_440,
    doneLoad: 96,
    doneAveragePowerW: 214,
    length: { kind: "short", seconds: 360 },
    ...patch,
  };
}

export function powerChart(slots: readonly PlanCalendarLapSlot[]): PlanCalendarRideChart {
  return {
    kind: "power",
    segments: slots.map((entry) => ({
      firstStep: entry.firstStep,
      lastStep: entry.lastStep,
      points: [
        [0, entry.done.kind === "done" ? entry.done.averagePowerW : null],
        [
          Math.max(
            1,
            Math.min(entry.plannedS, entry.done.kind === "done" ? entry.done.seconds : 1) - 1,
          ),
          entry.done.kind === "done" ? entry.done.averagePowerW : null,
        ],
      ],
    })),
  };
}

export const MAIN_SLOTS: readonly PlanCalendarLapSlot[] = [
  slot(0, 1_200, done(1_200, 176)),
  slot(1, 480, done(480, 258, IN_BAND)),
  slot(2, 240, done(240, 148)),
  slot(3, 480, done(480, 261, IN_BAND)),
  slot(4, 240, done(240, 148)),
  slot(5, 480, done(480, 263, IN_BAND)),
  slot(6, 240, done(240, 148)),
  slot(7, 480, done(370, 255, { ...IN_BAND, length: { kind: "short", seconds: 110 } })),
  slot(8, 960, done(660, 131, { length: { kind: "short", seconds: 300 } }), 9),
];

export const MAIN_ROWS: readonly PlanCalendarPlannedDoneRow[] = [
  { kind: "step", slot: 0 },
  {
    kind: "repeat",
    role: "work",
    reps: [
      { rep: 1, slot: 1 },
      { rep: 2, slot: 3 },
      { rep: 3, slot: 5 },
    ],
    averagePowerW: 261,
  },
  { kind: "repeat", role: "work", reps: [{ rep: 4, slot: 7 }], averagePowerW: 255 },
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
];

export function byLaps(
  slots: readonly PlanCalendarLapSlot[],
  rows: readonly PlanCalendarPlannedDoneRow[],
  chart: PlanCalendarRideChart = powerChart(slots),
): PlanCalendarRideAlignment {
  return { kind: "laps", slots: [...slots], rows: [...rows], chart };
}

export function stepsDetail(patch: Partial<StepsDetail> = {}): StepsDetail {
  const parsed = PlanCalendarRidePlanDetailSchema.parse({
    kind: "steps",
    planWorkoutId: workoutId(2),
    ftpWatts: FTP,
    whole: wholeRide(),
    steps: plannedSteps(THRESHOLD_4X8, FTP),
    alignedBy: byLaps(MAIN_SLOTS, MAIN_ROWS),
    lapsReadAtMs: 884_000_000_000,
    heartRate: null,
    ...patch,
  });
  if (parsed.kind !== "steps") throw new TypeError("The fixture is not a steps detail");
  return parsed;
}
