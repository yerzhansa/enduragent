import type { RideVariant, WorkoutBlock } from "./ride-profiles.js";

export type EventCategory = "WORKOUT" | "RACE_A" | "RACE_B";

export interface ScenarioEvent {
  readonly key: string;
  readonly category: EventCategory;
  readonly name: string;
  readonly blocks?: readonly WorkoutBlock[];
  readonly description?: string;
  readonly movingS?: number;
}

export interface ScenarioFileRide {
  readonly kind: "file";
  readonly key: string;
  readonly name: string;
  readonly startMinute: number;
  readonly blocks: readonly WorkoutBlock[];
  readonly variant: RideVariant;
  readonly sensors: "power-and-heart-rate" | "heart-rate-only";
  readonly setting: "outdoor" | "indoor";
}

export interface ScenarioManualRide {
  readonly kind: "manual";
  readonly key: string;
  readonly name: string;
  readonly startMinute: number;
  readonly movingS: number;
  readonly distanceM: number;
}

export interface ScenarioDay {
  readonly offset: number;
  readonly purpose: string;
  readonly event?: ScenarioEvent;
  readonly ride?: ScenarioFileRide | ScenarioManualRide;
}

const ENDURANCE_75: readonly WorkoutBlock[] = [
  { label: "Warmup", steps: [{ minutes: 10, percent: 50, rampToPercent: 65 }] },
  { label: "Main set", steps: [{ minutes: 60, percent: 68 }] },
  { label: "Cooldown", steps: [{ minutes: 5, percent: 50 }] },
];

const ENDURANCE_90: readonly WorkoutBlock[] = [
  { label: "Warmup", steps: [{ minutes: 10, percent: 50, rampToPercent: 65 }] },
  { label: "Main set", steps: [{ minutes: 75, percent: 70 }] },
  { label: "Cooldown", steps: [{ minutes: 5, percent: 50 }] },
];

const THRESHOLD_4X8: readonly WorkoutBlock[] = [
  { label: "Warmup", steps: [{ minutes: 15, percent: 50, rampToPercent: 75 }] },
  {
    label: "Main set",
    repeat: 4,
    steps: [
      { minutes: 8, percent: 98 },
      { minutes: 4, percent: 55 },
    ],
  },
  { label: "Cooldown", steps: [{ minutes: 10, percent: 50 }] },
];

const SWEET_SPOT_3X12: readonly WorkoutBlock[] = [
  { label: "Warmup", steps: [{ minutes: 15, percent: 50, rampToPercent: 75 }] },
  {
    label: "Main set",
    repeat: 3,
    steps: [
      { minutes: 12, percent: 90 },
      { minutes: 5, percent: 55 },
    ],
  },
  { label: "Cooldown", steps: [{ minutes: 10, percent: 50 }] },
];

const RECOVERY_45: readonly WorkoutBlock[] = [
  { label: "Recovery", steps: [{ minutes: 45, percent: 52 }] },
];

const EASY_60: readonly WorkoutBlock[] = [
  { label: "Endurance", steps: [{ minutes: 60, percent: 62 }] },
];

const ENDURANCE_45: readonly WorkoutBlock[] = [
  { label: "Warmup", steps: [{ minutes: 10, percent: 50, rampToPercent: 65 }] },
  { label: "Main set", steps: [{ minutes: 30, percent: 68 }] },
  { label: "Cooldown", steps: [{ minutes: 5, percent: 50 }] },
];

const LONG_120: readonly WorkoutBlock[] = [
  { label: "Warmup", steps: [{ minutes: 15, percent: 50, rampToPercent: 65 }] },
  { label: "Main set", steps: [{ minutes: 100, percent: 70 }] },
  { label: "Cooldown", steps: [{ minutes: 5, percent: 50 }] },
];

const FTP_TEST_20: readonly WorkoutBlock[] = [
  { label: "Warmup", steps: [{ minutes: 20, percent: 55, rampToPercent: 70 }] },
  {
    label: "Openers",
    repeat: 3,
    steps: [
      { minutes: 1, percent: 110 },
      { minutes: 1, percent: 50 },
    ],
  },
  { label: "Easy", steps: [{ minutes: 5, percent: 50 }] },
  { label: "20 minute test", steps: [{ minutes: 20, percent: 110 }] },
  { label: "Cooldown", steps: [{ minutes: 15, percent: 50 }] },
];

const ROAD_RACE: readonly WorkoutBlock[] = [
  { label: "Warmup", steps: [{ minutes: 15, percent: 55, rampToPercent: 75 }] },
  { label: "Race", steps: [{ minutes: 140, percent: 86 }] },
  { label: "Cooldown", steps: [{ minutes: 5, percent: 50 }] },
];

const AS_PLANNED: RideVariant = { kind: "as-planned" };

function workout(key: string, name: string, blocks: readonly WorkoutBlock[]): ScenarioEvent {
  return { key, category: "WORKOUT", name, blocks };
}

function fileRide(
  key: string,
  name: string,
  blocks: readonly WorkoutBlock[],
  variant: RideVariant = AS_PLANNED,
  sensors: ScenarioFileRide["sensors"] = "power-and-heart-rate",
  setting: ScenarioFileRide["setting"] = "outdoor",
): ScenarioFileRide {
  return { kind: "file", key, name, startMinute: 7 * 60, blocks, variant, sensors, setting };
}

export const SCENARIO_DAYS: readonly ScenarioDay[] = [
  {
    offset: -20,
    purpose: "planned endurance workout with a matching power+HR ride (done as planned)",
    event: workout("plan-endurance-75", "Synthetic Endurance 75", ENDURANCE_75),
    ride: fileRide("ride-endurance-75", "Synthetic Endurance 75", ENDURANCE_75),
  },
  {
    offset: -19,
    purpose: "unplanned easy ride for training load (extra ride)",
    ride: fileRide("ride-easy-60-a", "Synthetic Easy Spin", EASY_60, {
      kind: "easier",
      factor: 0.95,
    }),
  },
  {
    offset: -18,
    purpose:
      "planned threshold 4x8 with an indoor trainer ride whose laps line up with every step (lap-aligned planned vs done)",
    event: workout("plan-threshold-4x8-a", "Synthetic Threshold 4x8", THRESHOLD_4X8),
    ride: fileRide(
      "ride-threshold-4x8-a",
      "Synthetic Threshold 4x8",
      THRESHOLD_4X8,
      AS_PLANNED,
      "power-and-heart-rate",
      "indoor",
    ),
  },
  {
    offset: -16,
    purpose: "planned sweet spot workout with no ride (missed)",
    event: workout("plan-sweet-spot-missed", "Synthetic Sweet Spot 3x12", SWEET_SPOT_3X12),
  },
  {
    offset: -15,
    purpose: "planned recovery ride done with a heart-rate strap only, no power (HR-only fallback)",
    event: workout("plan-recovery-45", "Synthetic Recovery 45", RECOVERY_45),
    ride: fileRide(
      "ride-recovery-hr-only",
      "Synthetic Recovery Spin (no power meter)",
      RECOVERY_45,
      AS_PLANNED,
      "heart-rate-only",
    ),
  },
  {
    offset: -14,
    purpose: "unplanned social ride (extra ride on a day without a planned workout)",
    ride: fileRide("ride-extra-coffee", "Synthetic Coffee Ride", EASY_60, {
      kind: "easier",
      factor: 1.05,
    }),
  },
  {
    offset: -13,
    purpose: "planned threshold 4x8, indoor, rep 3 cut short and rep 4 skipped (done differently)",
    event: workout("plan-threshold-4x8-b", "Synthetic Threshold 4x8", THRESHOLD_4X8),
    ride: fileRide(
      "ride-threshold-cut-short",
      "Synthetic Threshold 4x8 (cut short)",
      THRESHOLD_4X8,
      { kind: "cut-short", repeatBlock: 1, cutRep: 2 },
      "power-and-heart-rate",
      "indoor",
    ),
  },
  {
    offset: -12,
    purpose: "summary-only manual activity: time and distance, no file, no streams",
    ride: {
      kind: "manual",
      key: "manual-commute",
      name: "Synthetic Commute (manual entry)",
      startMinute: 8 * 60,
      movingS: 40 * 60,
      distanceM: 15_000,
    },
  },
  {
    offset: -11,
    purpose: "planned long endurance workout done as planned",
    event: workout("plan-endurance-90", "Synthetic Endurance 90", ENDURANCE_90),
    ride: fileRide("ride-endurance-90", "Synthetic Endurance 90", ENDURANCE_90),
  },
  {
    offset: -9,
    purpose:
      "race Event (RACE_B) with a long, steady-power race ride on the same day (race review)",
    event: {
      key: "race-road-race",
      category: "RACE_B",
      name: "Synthetic Spring Road Race",
      description: "Synthetic road race, about 2 h 40 min",
      movingS: 160 * 60,
    },
    ride: fileRide("ride-road-race", "Synthetic Spring Road Race", ROAD_RACE),
  },
  {
    offset: -7,
    purpose:
      "planned 20-minute FTP test with a ride: warm-up, openers, 20 min hard at 110% FTP, cool-down",
    event: workout("plan-ftp-test", "Synthetic FTP Test 20 min", FTP_TEST_20),
    ride: fileRide("ride-ftp-test", "Synthetic FTP Test 20 min", FTP_TEST_20),
  },
  {
    offset: -4,
    purpose: "unplanned endurance ride close to today (recent extra ride)",
    ride: fileRide("ride-easy-60-b", "Synthetic Endurance Ride", EASY_60),
  },
  {
    offset: 0,
    purpose: "workout planned for the seed day, not ridden yet (today, later missed)",
    event: workout("plan-today-endurance-45", "Synthetic Endurance 45", ENDURANCE_45),
  },
  {
    offset: 1,
    purpose: "future planned workout added by hand in intervals.icu",
    event: workout("plan-future-easy-60", "Synthetic Endurance 60", EASY_60),
  },
  {
    offset: 3,
    purpose: "future planned threshold workout added by hand in intervals.icu",
    event: workout("plan-future-threshold", "Synthetic Threshold 4x8", THRESHOLD_4X8),
  },
  {
    offset: 5,
    purpose: "future planned long ride added by hand in intervals.icu",
    event: workout("plan-future-long", "Synthetic Long Ride 2h", LONG_120),
  },
  {
    offset: 46,
    purpose: "future goal race (RACE_A) for Plan creation in Chat and race cards on Calendar",
    event: {
      key: "race-goal-gran-fondo",
      category: "RACE_A",
      name: "Synthetic Gran Fondo",
      description: "Synthetic goal event, about 4 h",
      movingS: 4 * 3_600,
    },
  },
];
