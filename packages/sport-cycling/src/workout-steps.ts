import type { WorkoutType } from "./templates.js";

export type StepSession = WorkoutType | "opener" | "race";

export const POWER_RANGE: Readonly<Record<StepSession, readonly [number, number]>> = Object.freeze({
  endurance: [0.56, 0.75],
  sweet_spot: [0.88, 0.94],
  threshold: [0.91, 1.05],
  long: [0.56, 0.75],
  recovery: [0.45, 0.54],
  opener: [0.91, 1.05],
  race: [0.65, 0.85],
});

export const WARM_UP_PERCENT = Object.freeze({ low: 45, high: 65 });
export const COOL_DOWN_PERCENT = 45;
export const SET_RECOVERY_PERCENT = 50;
export const SWEET_SPOT_SET = Object.freeze({ repeats: 3, recoveryMinutes: 3 });

export type WorkoutTarget =
  | { readonly kind: "steady"; readonly percent: number }
  | { readonly kind: "range"; readonly low: number; readonly high: number }
  | { readonly kind: "ramp"; readonly from: number; readonly to: number }
  | { readonly kind: "max" };

export interface WorkoutStep {
  readonly part: "warm-up" | "main" | "interval" | "recovery" | "cool-down";
  readonly seconds: number;
  readonly target: WorkoutTarget;
}

export type WorkoutBlock =
  | { readonly kind: "step"; readonly step: WorkoutStep }
  | {
      readonly kind: "repeat";
      readonly times: number;
      readonly steps: readonly [WorkoutStep, WorkoutStep];
    };

export interface WorkoutContent {
  readonly version: 1;
  readonly zone: "recovery" | "endurance" | "sweet-spot" | "ftp-test";
  readonly load: number;
  readonly why: "recover" | "aerobic-base" | "endurance" | "sustained-power" | "set-ftp";
  readonly blocks: readonly WorkoutBlock[];
}

export type ContentWorkoutKind = "hard" | "endurance" | "long" | "easy" | "event" | "ftp-test";

export const FTP_TEST_MINUTES = 60;
const OPENER_PERCENT = 110;

const SHORTEST_SWEET_SPOT_MINUTES = 25;
const SHORTEST_THREE_SET_MINUTES = 35;
const SHORTEST_EASY_WARM_UP_MINUTES = 15;
const EASY_WARM_UP_MINUTES = 5;

function percentRange(range: readonly [number, number]): WorkoutTarget {
  return { kind: "range", low: Math.round(range[0] * 100), high: Math.round(range[1] * 100) };
}

const WARM_UP: WorkoutTarget = { kind: "range", ...WARM_UP_PERCENT };
const COOL_DOWN: WorkoutTarget = { kind: "steady", percent: COOL_DOWN_PERCENT };
const ENDURANCE = percentRange(POWER_RANGE.endurance);
const RECOVERY = percentRange(POWER_RANGE.recovery);

function step(part: WorkoutStep["part"], minutes: number, target: WorkoutTarget): WorkoutBlock[] {
  return minutes <= 0 ? [] : [{ kind: "step", step: { part, seconds: minutes * 60, target } }];
}

function warmUpMinutes(minutes: number): number {
  return Math.min(10, Math.floor(minutes / 4));
}

function steadyRide(minutes: number): WorkoutBlock[] {
  const warmUp = warmUpMinutes(minutes);
  const coolDown = Math.min(10, Math.floor(minutes / 5));
  return [
    ...step("warm-up", warmUp, WARM_UP),
    ...step("main", minutes - warmUp - coolDown, ENDURANCE),
    ...step("cool-down", coolDown, COOL_DOWN),
  ];
}

function sweetSpotRide(minutes: number, intervals: IntervalLength): WorkoutBlock[] {
  const warmUp = warmUpMinutes(minutes);
  const { recoveryMinutes } = SWEET_SPOT_SET;
  const repeats =
    minutes < SHORTEST_THREE_SET_MINUTES || intervals === "long" ? 2 : SWEET_SPOT_SET.repeats;
  const shortestCoolDown = Math.ceil((minutes * 15) / 100);
  const work = Math.floor((minutes - warmUp - shortestCoolDown) / repeats) - recoveryMinutes;
  return [
    ...step("warm-up", warmUp, WARM_UP),
    {
      kind: "repeat",
      times: repeats,
      steps: [
        { part: "interval", seconds: work * 60, target: percentRange(POWER_RANGE.sweet_spot) },
        {
          part: "recovery",
          seconds: recoveryMinutes * 60,
          target: { kind: "steady", percent: SET_RECOVERY_PERCENT },
        },
      ],
    },
    ...step("cool-down", minutes - warmUp - repeats * (work + recoveryMinutes), COOL_DOWN),
  ];
}

function easyRide(minutes: number): WorkoutBlock[] {
  return minutes < SHORTEST_EASY_WARM_UP_MINUTES
    ? step("main", minutes, RECOVERY)
    : [
        ...step("warm-up", EASY_WARM_UP_MINUTES, RECOVERY),
        ...step("main", minutes - EASY_WARM_UP_MINUTES, RECOVERY),
      ];
}

const FTP_TEST_BLOCKS: readonly WorkoutBlock[] = [
  ...step("warm-up", 14, { kind: "ramp", from: WARM_UP_PERCENT.low, to: WARM_UP_PERCENT.high }),
  {
    kind: "repeat",
    times: 2,
    steps: [
      { part: "interval", seconds: 60, target: { kind: "steady", percent: OPENER_PERCENT } },
      { part: "recovery", seconds: 120, target: { kind: "steady", percent: SET_RECOVERY_PERCENT } },
    ],
  },
  ...step("recovery", 5, { kind: "steady", percent: SET_RECOVERY_PERCENT }),
  ...step("main", 20, { kind: "max" }),
  ...step("cool-down", 15, COOL_DOWN),
];

export type IntervalLength = "standard" | "long";

type Shape = Pick<WorkoutContent, "zone" | "why"> & {
  readonly blocks: (minutes: number, intervals: IntervalLength) => WorkoutBlock[];
};

const SHAPES: Readonly<Record<Exclude<ContentWorkoutKind, "event" | "ftp-test">, Shape>> = {
  hard: { zone: "sweet-spot", why: "sustained-power", blocks: sweetSpotRide },
  endurance: { zone: "endurance", why: "aerobic-base", blocks: steadyRide },
  long: { zone: "endurance", why: "endurance", blocks: steadyRide },
  easy: { zone: "recovery", why: "recover", blocks: easyRide },
};

function doubledPercent(target: WorkoutTarget): number {
  switch (target.kind) {
    case "steady":
      return target.percent * 2;
    case "range":
      return target.low + target.high;
    case "ramp":
      return target.from + target.to;
    case "max":
      return 200;
  }
}

function workoutSteps(blocks: readonly WorkoutBlock[]): WorkoutStep[] {
  return blocks.flatMap((block) =>
    block.kind === "step"
      ? [block.step]
      : Array.from({ length: block.times }, () => block.steps).flat(),
  );
}

export function workoutLoad(blocks: readonly WorkoutBlock[]): number {
  const weighted = workoutSteps(blocks).reduce(
    (sum, entry) => sum + entry.seconds * doubledPercent(entry.target) ** 2,
    0,
  );
  return Math.round(weighted / 1_440_000);
}

export function workoutContent(
  kind: ContentWorkoutKind,
  minutes: number,
  intervals: IntervalLength = "standard",
): WorkoutContent | undefined {
  if (kind === "event" || !Number.isInteger(minutes) || minutes <= 0) return undefined;
  if (kind === "ftp-test") {
    return minutes === FTP_TEST_MINUTES
      ? {
          version: 1,
          zone: "ftp-test",
          load: workoutLoad(FTP_TEST_BLOCKS),
          why: "set-ftp",
          blocks: FTP_TEST_BLOCKS,
        }
      : undefined;
  }
  const shape =
    kind === "hard" && minutes < SHORTEST_SWEET_SPOT_MINUTES ? SHAPES.endurance : SHAPES[kind];
  const blocks = shape.blocks(minutes, intervals);
  return { version: 1, zone: shape.zone, load: workoutLoad(blocks), why: shape.why, blocks };
}

function durationText(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return `${rest}s`;
  return rest === 0 ? `${minutes}m` : `${minutes}m${rest}`;
}

function targetText(target: WorkoutTarget): string | null {
  switch (target.kind) {
    case "steady":
      return `${target.percent}%`;
    case "range":
      return `${target.low}-${target.high}%`;
    case "ramp":
      return `ramp ${target.from}-${target.to}%`;
    case "max":
      return null;
  }
}

function stepLine(entry: WorkoutStep): string | null {
  const target = targetText(entry.target);
  return target === null ? null : `- ${durationText(entry.seconds)} ${target}`;
}

const SECTION_HEADER: Readonly<Partial<Record<WorkoutStep["part"], string>>> = {
  "warm-up": "Warmup",
  "cool-down": "Cooldown",
};

function blockLines(block: WorkoutBlock): readonly (string | null)[] {
  if (block.kind === "repeat") return [`${block.times}x`, ...block.steps.map(stepLine)];
  const header = SECTION_HEADER[block.step.part];
  return header === undefined ? [stepLine(block.step)] : [header, stepLine(block.step)];
}

function startsSection(block: WorkoutBlock): boolean {
  return block.kind === "repeat" || SECTION_HEADER[block.step.part] !== undefined;
}

export function intervalsStepsText(content: WorkoutContent): string | null {
  const lines = content.blocks.flatMap((block, index) => {
    const previous = content.blocks[index - 1];
    const apart = previous !== undefined && (startsSection(block) || previous.kind === "repeat");
    return apart ? ["", ...blockLines(block)] : blockLines(block);
  });
  return lines.every((line): line is string => line !== null) ? lines.join("\n") : null;
}
