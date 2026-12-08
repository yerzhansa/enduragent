import { z } from "zod";
import type { CadenceRange, ExecutableWorkout, StepTarget } from "@enduragent/kernel/trainer";
import type { CyclingPowerZone } from "../zones.js";
import {
  MAX_REPEAT_TIMES,
  executableWorkoutFromBlocks,
  fractionTarget,
  percentTarget,
  repeatedStepIntent,
  sectionIntent,
  wattsTarget,
  zoneFtpFraction,
  type TrainerBlock,
  type TrainerStepDraft,
} from "./blocks.js";

export type IntervalsWorkoutDocErrorReason =
  | "invalid_shape"
  | "unsupported_step"
  | "unsupported_target";

export class IntervalsWorkoutDocError extends Error {
  constructor(
    readonly reason: IntervalsWorkoutDocErrorReason,
    readonly path: string,
    detail: string,
  ) {
    super(`${path}: ${detail}`);
    this.name = "IntervalsWorkoutDocError";
  }
}

const MAX_DOC_STEPS = 500;
const MAX_TEXT_CHARS = 1_000;
const ZONES: readonly CyclingPowerZone[] = [1, 2, 3, 4, 5, 6, 7];

const amount = z.number().finite();

const powerSchema = z.looseObject({
  value: amount.nullish(),
  start: amount.nullish(),
  end: amount.nullish(),
  units: z.string(),
});

const cadenceSchema = z.looseObject({
  value: amount.nullish(),
  start: amount.nullish(),
  end: amount.nullish(),
  units: z.literal("rpm"),
});

const stepSchema = z.looseObject({
  duration: amount.nullish(),
  distance: amount.nullish(),
  power: powerSchema.nullish(),
  cadence: cadenceSchema.nullish(),
  hr: z.unknown().optional(),
  pace: z.unknown().optional(),
  ramp: z.boolean().nullish(),
  freeride: z.boolean().nullish(),
  maxeffort: z.boolean().nullish(),
  warmup: z.boolean().nullish(),
  cooldown: z.boolean().nullish(),
  text: z.string().max(MAX_TEXT_CHARS).nullish(),
  reps: z.number().int().nullish(),
  steps: z.array(z.unknown()).max(MAX_DOC_STEPS).nullish(),
});

const docSchema = z.looseObject({
  steps: z.array(z.unknown()).min(1).max(MAX_DOC_STEPS),
});

type DocStep = z.infer<typeof stepSchema>;
type DocPower = z.infer<typeof powerSchema>;
type DocCadence = z.infer<typeof cadenceSchema>;

function parseAt<T>(schema: z.ZodType<T>, value: unknown, path: string): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const where = issue === undefined ? path : [path, ...issue.path.map(String)].join(".");
  throw new IntervalsWorkoutDocError("invalid_shape", where, issue?.message ?? "invalid value");
}

function positive(value: number | null | undefined, path: string): number | null {
  if (value === null || value === undefined) return null;
  if (value <= 0) throw new IntervalsWorkoutDocError("invalid_shape", path, "must be positive");
  return value;
}

function range(
  source: DocPower | DocCadence,
  path: string,
): { readonly start: number; readonly end: number; readonly isRange: boolean } {
  const value = positive(source.value, `${path}.value`);
  const start = positive(source.start, `${path}.start`);
  const end = positive(source.end, `${path}.end`);
  if (start !== null && end !== null) return { start, end, isRange: true };
  if (value !== null) return { start: value, end: value, isRange: false };
  throw new IntervalsWorkoutDocError("invalid_shape", path, "needs value or start and end");
}

function zone(value: number, path: string): CyclingPowerZone {
  const found = ZONES.find((candidate) => candidate === value);
  if (found === undefined) {
    throw new IntervalsWorkoutDocError("invalid_shape", path, "power zone must be 1..7");
  }
  return found;
}

function powerTarget(power: DocPower, ramp: boolean, path: string): StepTarget {
  const { start, end, isRange } = range(power, path);
  if (ramp && !isRange) {
    throw new IntervalsWorkoutDocError("invalid_shape", path, "a ramp needs start and end");
  }
  const low = ramp ? start : Math.min(start, end);
  const high = ramp ? end : Math.max(start, end);
  switch (power.units) {
    case "%ftp":
      return percentTarget(low, high, ramp);
    case "w":
      return wattsTarget(low, high, ramp);
    case "power_zone":
      return fractionTarget(
        zoneFtpFraction(zone(low, isRange ? `${path}.start` : `${path}.value`)),
        zoneFtpFraction(zone(high, isRange ? `${path}.end` : `${path}.value`)),
        ramp,
      );
    default:
      throw new IntervalsWorkoutDocError(
        "unsupported_target",
        `${path}.units`,
        `power units "${power.units}" are not supported`,
      );
  }
}

function present(value: unknown): boolean {
  return value !== null && value !== undefined;
}

function stepTarget(step: DocStep, path: string): StepTarget {
  if (step.maxeffort === true) return { kind: "max_effort" };
  if (step.freeride === true) return { kind: "free_ride", slopePercent: null };
  if (step.power !== null && step.power !== undefined) {
    return powerTarget(step.power, step.ramp === true, `${path}.power`);
  }
  if (present(step.hr) || present(step.pace)) {
    throw new IntervalsWorkoutDocError(
      "unsupported_target",
      path,
      "heart rate and pace targets are not supported",
    );
  }
  return { kind: "free_ride", slopePercent: null };
}

function cadenceRange(step: DocStep, path: string): CadenceRange | null {
  if (step.cadence === null || step.cadence === undefined) return null;
  const { start, end } = range(step.cadence, `${path}.cadence`);
  return { low: Math.min(start, end), high: Math.max(start, end) };
}

function leafDraft(
  step: DocStep,
  intent: TrainerStepDraft["intent"],
  path: string,
): TrainerStepDraft {
  if ((step.distance ?? 0) > 0) {
    throw new IntervalsWorkoutDocError(
      "unsupported_step",
      path,
      "distance steps are not supported",
    );
  }
  const seconds = Math.round(positive(step.duration, `${path}.duration`) ?? 0);
  if (seconds < 1) {
    throw new IntervalsWorkoutDocError("invalid_shape", `${path}.duration`, "must be at least 1 s");
  }
  const label = step.text?.trim() ?? "";
  return {
    seconds,
    intent,
    target: stepTarget(step, path),
    cadenceRpm: cadenceRange(step, path),
    label: label.length > 0 ? label : null,
    cues: [],
  };
}

function isGroup(step: DocStep): boolean {
  return present(step.reps) || present(step.steps);
}

function topLevelIntent(step: DocStep): TrainerStepDraft["intent"] {
  if (step.warmup === true) return sectionIntent("warmup");
  if (step.cooldown === true) return sectionIntent("cooldown");
  return sectionIntent("main");
}

function block(raw: unknown, path: string): TrainerBlock {
  const step = parseAt(stepSchema, raw, path);
  if (!isGroup(step)) return { kind: "step", step: leafDraft(step, topLevelIntent(step), path) };
  const times = step.reps ?? 0;
  if (times < 1 || times > MAX_REPEAT_TIMES) {
    throw new IntervalsWorkoutDocError(
      "invalid_shape",
      `${path}.reps`,
      `must be 1..${MAX_REPEAT_TIMES}`,
    );
  }
  const children = step.steps ?? [];
  if (children.length === 0) {
    throw new IntervalsWorkoutDocError("invalid_shape", `${path}.steps`, "must not be empty");
  }
  const steps = children.map((rawChild, index) => {
    const childPath = `${path}.steps[${index}]`;
    const child = parseAt(stepSchema, rawChild, childPath);
    if (isGroup(child)) {
      throw new IntervalsWorkoutDocError(
        "unsupported_step",
        childPath,
        "nested repeats are not supported",
      );
    }
    return leafDraft(child, repeatedStepIntent(index), childPath);
  });
  return { kind: "repeat", times, steps };
}

export function intervalsWorkoutDocToExecutable(doc: unknown, title: string): ExecutableWorkout {
  const parsed = parseAt(docSchema, doc, "workout_doc");
  return executableWorkoutFromBlocks(
    title,
    parsed.steps.map((raw, index) => block(raw, `workout_doc.steps[${index}]`)),
  );
}
