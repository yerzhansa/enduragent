import { z } from "zod";

export type WorkoutSourceFormat = "zwo" | "mrc" | "erg";

export interface WorkoutParserLimits {
  readonly candidates: number;
  readonly segmentsPerWorkout: number;
  readonly durationSeconds: number;
  readonly diagnostics: number;
  readonly diagnosticChars: number;
  readonly titleChars: number;
  readonly purposeChars: number;
}

export type WorkoutPowerTarget =
  | { readonly kind: "ftp_fraction_range"; readonly low: number; readonly high: number }
  | { readonly kind: "ftp_percent_range"; readonly low: number; readonly high: number }
  | { readonly kind: "watts_range"; readonly low: number; readonly high: number };

export interface WorkoutCadenceRange {
  readonly low: number;
  readonly high: number;
}

export const MAX_WORKOUT_CUES = 500;
export const MAX_WORKOUT_CUE_CHARS = 200;
export const MAX_FREE_RIDE_SLOPE_PERCENT = 25;

export type NormalizedSegmentIntent = "warmup" | "work" | "recovery" | "cooldown";

export interface NormalizedWorkoutCue {
  readonly offsetSeconds: number;
  readonly text: string;
}

export interface NormalizedRepeatPosition {
  readonly group: number;
  readonly rep: number;
  readonly reps: number;
}

export interface NormalizedWorkoutSegment {
  readonly segmentId: string;
  readonly kind: "steady" | "ramp" | "free_ride";
  readonly seconds: number;
  readonly power?: WorkoutPowerTarget;
  readonly cadenceRpm?: WorkoutCadenceRange;
  readonly descending?: true;
  readonly slopePercent?: number;
  readonly intent?: NormalizedSegmentIntent;
  readonly repeat?: NormalizedRepeatPosition;
  readonly cues?: readonly NormalizedWorkoutCue[];
}

export interface NormalizedWorkout {
  readonly workoutId: string;
  readonly title: string;
  readonly sport: "cycling";
  readonly durationSeconds: number;
  readonly purpose: string | null;
  readonly segments: readonly NormalizedWorkoutSegment[];
}

export interface NormalizedWorkoutSet {
  readonly schemaVersion: 1;
  readonly setId: string;
  readonly sourceFormat: WorkoutSourceFormat;
  readonly parserVersion: string;
  readonly selectedWorkoutId: string | null;
  readonly workouts: readonly NormalizedWorkout[];
  readonly diagnostics: readonly string[];
}

function positiveInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(`${name} must be a positive safe integer`);
  }
}

export function validateWorkoutParserLimits(limits: WorkoutParserLimits): void {
  positiveInteger(limits.candidates, "candidates");
  positiveInteger(limits.segmentsPerWorkout, "segmentsPerWorkout");
  positiveInteger(limits.durationSeconds, "durationSeconds");
  positiveInteger(limits.diagnostics, "diagnostics");
  positiveInteger(limits.diagnosticChars, "diagnosticChars");
  positiveInteger(limits.titleChars, "titleChars");
  positiveInteger(limits.purposeChars, "purposeChars");
}

export function normalizedWorkoutSetSchema(limits: WorkoutParserLimits) {
  validateWorkoutParserLimits(limits);
  const id = z.string().min(1).max(128);
  const rangeShape = { low: z.number().positive().finite(), high: z.number().positive().finite() };
  const range = z
    .object(rangeShape)
    .strict()
    .refine((value) => value.low <= value.high, { message: "range must be ordered" });
  const power = z
    .discriminatedUnion("kind", [
      z.object({ ...rangeShape, kind: z.literal("ftp_fraction_range") }).strict(),
      z.object({ ...rangeShape, kind: z.literal("ftp_percent_range") }).strict(),
      z.object({ ...rangeShape, kind: z.literal("watts_range") }).strict(),
    ])
    .superRefine((value, context) => {
      if (value.low > value.high) {
        context.addIssue({ code: "custom", path: ["high"], message: "range must be ordered" });
      }
    });
  const cue = z
    .object({
      offsetSeconds: z.number().int().nonnegative(),
      text: z.string().min(1).max(MAX_WORKOUT_CUE_CHARS),
    })
    .strict();
  const repeat = z
    .object({
      group: z.number().int().positive(),
      rep: z.number().int().positive(),
      reps: z.number().int().positive(),
    })
    .strict()
    .refine((value) => value.rep <= value.reps, { message: "rep must not exceed reps" });
  const segment = z
    .object({
      segmentId: id,
      kind: z.enum(["steady", "ramp", "free_ride"]),
      seconds: z.number().int().positive(),
      power: power.optional(),
      cadenceRpm: range.optional(),
      descending: z.literal(true).optional(),
      slopePercent: z
        .number()
        .finite()
        .min(-MAX_FREE_RIDE_SLOPE_PERCENT)
        .max(MAX_FREE_RIDE_SLOPE_PERCENT)
        .optional(),
      intent: z.enum(["warmup", "work", "recovery", "cooldown"]).optional(),
      repeat: repeat.optional(),
      cues: z.array(cue).min(1).max(MAX_WORKOUT_CUES).optional(),
    })
    .strict()
    .superRefine((value, context) => {
      const issue = (path: string, message: string): void => {
        context.addIssue({ code: "custom", path: [path], message });
      };
      if (value.kind !== "free_ride" && value.power === undefined) {
        issue("power", "targeted segment requires power");
      }
      if (value.descending !== undefined && value.kind !== "ramp") {
        issue("descending", "only a ramp can descend");
      }
      if (value.slopePercent !== undefined && value.kind !== "free_ride") {
        issue("slopePercent", "only a free ride has a slope");
      }
      if (value.cues?.some((entry) => entry.offsetSeconds >= value.seconds) === true) {
        issue("cues", "cue must start inside its segment");
      }
    });
  const workout = z
    .object({
      workoutId: id,
      title: z.string().min(1).max(limits.titleChars),
      sport: z.literal("cycling"),
      durationSeconds: z.number().int().positive().max(limits.durationSeconds),
      purpose: z.string().min(1).max(limits.purposeChars).nullable(),
      segments: z.array(segment).min(1).max(limits.segmentsPerWorkout),
    })
    .strict()
    .superRefine((value, context) => {
      if (
        value.segments.reduce((total, current) => total + current.seconds, 0) !==
        value.durationSeconds
      ) {
        context.addIssue({
          code: "custom",
          path: ["durationSeconds"],
          message: "duration must equal segment sum",
        });
      }
      if (
        value.segments.reduce((total, current) => total + (current.cues?.length ?? 0), 0) >
        MAX_WORKOUT_CUES
      ) {
        context.addIssue({ code: "custom", path: ["segments"], message: "too many cues" });
      }
    });
  return z
    .object({
      schemaVersion: z.literal(1),
      setId: id,
      sourceFormat: z.enum(["zwo", "mrc", "erg"]),
      parserVersion: z.string().min(1).max(128),
      selectedWorkoutId: id.nullable(),
      workouts: z.array(workout).min(1).max(limits.candidates),
      diagnostics: z.array(z.string().min(1).max(limits.diagnosticChars)).max(limits.diagnostics),
    })
    .strict()
    .superRefine((value, context) => {
      const ids = value.workouts.map((candidate) => candidate.workoutId);
      if (new Set(ids).size !== ids.length) {
        context.addIssue({ code: "custom", path: ["workouts"], message: "duplicate workout id" });
      }
      if (value.selectedWorkoutId !== null && !ids.includes(value.selectedWorkoutId)) {
        context.addIssue({
          code: "custom",
          path: ["selectedWorkoutId"],
          message: "selected workout must exist",
        });
      }
    });
}

export function parseNormalizedWorkoutSet(
  value: unknown,
  limits: WorkoutParserLimits,
): NormalizedWorkoutSet {
  return normalizedWorkoutSetSchema(limits).parse(value) as NormalizedWorkoutSet;
}
