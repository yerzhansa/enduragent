import { z } from "zod";
import { PlanCalendarRacePowerSchema, PlanCalendarRaceRoleSchema } from "./plan-calendar-race.js";
import { PlanWorkoutStepSchema } from "./plan-workout-content.js";

const ActivityIdSchema = z.string().regex(/^[0-9a-f]{64}$/u);
const UlidSchema = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/u);
const SecondsSchema = z.number().int().min(0).max(31_536_000);
const WattsSchema = z.number().int().min(0).max(20_000);
const BpmSchema = z.number().int().min(0).max(500);
const LoadSchema = z.number().min(0).max(10_000);
const IndexSchema = z.number().int().min(0).max(1_599);
const ZoneSchema = z.number().int().min(1).max(10);

export const PLAN_CALENDAR_SERIES_POINTS = 300;

export const PlanCalendarPlannedWattsSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("steady"), watts: WattsSchema }).strict(),
  z.object({ kind: z.literal("range"), low: WattsSchema, high: WattsSchema }).strict(),
  z.object({ kind: z.literal("ramp"), from: WattsSchema, to: WattsSchema }).strict(),
]);
export type PlanCalendarPlannedWatts = z.infer<typeof PlanCalendarPlannedWattsSchema>;

export const PlanCalendarPlannedStepSchema = PlanWorkoutStepSchema.extend({
  startS: SecondsSchema,
  watts: PlanCalendarPlannedWattsSchema.nullable(),
}).strict();
export type PlanCalendarPlannedStep = z.infer<typeof PlanCalendarPlannedStepSchema>;

export const PlanCalendarLengthDifferenceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("as-planned") }).strict(),
  z.object({ kind: z.enum(["short", "long"]), seconds: SecondsSchema.min(1) }).strict(),
]);
export type PlanCalendarLengthDifference = z.infer<typeof PlanCalendarLengthDifferenceSchema>;

export const PlanCalendarPowerDifferenceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["not-judged", "in-band"]) }).strict(),
  z.object({ kind: z.enum(["below", "above"]), watts: WattsSchema.min(1) }).strict(),
]);
export type PlanCalendarPowerDifference = z.infer<typeof PlanCalendarPowerDifferenceSchema>;

export const PlanCalendarSlotDoneSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("not-done") }).strict(),
  z
    .object({
      kind: z.literal("done"),
      seconds: SecondsSchema,
      averagePowerW: WattsSchema.nullable(),
      powerReadingsMissing: z.boolean(),
      averageHeartRateBpm: BpmSchema.nullable(),
      length: PlanCalendarLengthDifferenceSchema,
      power: PlanCalendarPowerDifferenceSchema,
    })
    .strict(),
]);
export type PlanCalendarSlotDone = z.infer<typeof PlanCalendarSlotDoneSchema>;

export function slotAsPlanned(done: PlanCalendarSlotDone): boolean {
  return (
    done.kind === "done" &&
    done.length.kind === "as-planned" &&
    (done.power.kind === "in-band" || done.power.kind === "not-judged")
  );
}

export const PlanCalendarLapSlotSchema = z
  .object({
    firstStep: IndexSchema,
    lastStep: IndexSchema,
    plannedS: SecondsSchema,
    done: PlanCalendarSlotDoneSchema,
  })
  .strict();
export type PlanCalendarLapSlot = z.infer<typeof PlanCalendarLapSlotSchema>;

export const PlanCalendarPlannedDoneRowSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("step"), slot: IndexSchema }).strict(),
  z
    .object({
      kind: z.literal("repeat"),
      role: z.enum(["work", "rest"]),
      reps: z
        .array(z.object({ rep: z.number().int().min(1).max(20), slot: IndexSchema }).strict())
        .min(1)
        .max(20),
      averagePowerW: WattsSchema.nullable(),
    })
    .strict(),
]);
export type PlanCalendarPlannedDoneRow = z.infer<typeof PlanCalendarPlannedDoneRowSchema>;

export const PlanCalendarRideChartSchema = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("none"), reason: z.enum(["no-ftp", "no-power", "too-many-steps"]) })
    .strict(),
  z
    .object({
      kind: z.literal("power"),
      segments: z
        .array(
          z
            .object({
              firstStep: IndexSchema,
              lastStep: IndexSchema,
              points: z
                .array(z.tuple([SecondsSchema, WattsSchema.nullable()]))
                .max(PLAN_CALENDAR_SERIES_POINTS),
            })
            .strict(),
        )
        .max(1_600),
    })
    .strict(),
]);
export type PlanCalendarRideChart = z.infer<typeof PlanCalendarRideChartSchema>;

export function ridePowerOverTime(chart: PlanCalendarRideChart): boolean {
  return chart.kind === "power" || chart.reason !== "no-power";
}

export const PlanCalendarRideAlignmentSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("laps"),
      slots: z.array(PlanCalendarLapSlotSchema).max(1_600),
      rows: z.array(PlanCalendarPlannedDoneRowSchema).max(1_600),
      chart: PlanCalendarRideChartSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("time"),
      reason: z.enum(["reading", "failed", "no-file", "one-lap", "no-laps", "laps-dont-match"]),
      chart: PlanCalendarRideChartSchema,
    })
    .strict(),
]);
export type PlanCalendarRideAlignment = z.infer<typeof PlanCalendarRideAlignmentSchema>;

export const PlanCalendarWholeRideSchema = z
  .object({
    plannedS: SecondsSchema.nullable(),
    plannedLoad: LoadSchema.nullable(),
    doneS: SecondsSchema.nullable(),
    doneLoad: LoadSchema.nullable(),
    doneAveragePowerW: WattsSchema.nullable(),
    length: PlanCalendarLengthDifferenceSchema.nullable(),
  })
  .strict();
export type PlanCalendarWholeRide = z.infer<typeof PlanCalendarWholeRideSchema>;

export const PlanCalendarRideHeartRateSchema = z
  .object({
    fromZone: ZoneSchema,
    toZone: ZoneSchema,
    percent: z.number().int().min(0).max(100),
  })
  .strict();
export type PlanCalendarRideHeartRate = z.infer<typeof PlanCalendarRideHeartRateSchema>;

export const PlanCalendarRidePlanDetailSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("not-confirmed") }).strict(),
  z
    .object({
      kind: z.literal("no-steps"),
      planWorkoutId: UlidSchema,
      whole: PlanCalendarWholeRideSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("steps"),
      planWorkoutId: UlidSchema,
      ftpWatts: z.number().int().min(1).max(9_999).nullable(),
      whole: PlanCalendarWholeRideSchema,
      steps: z.array(PlanCalendarPlannedStepSchema).min(1).max(1_600),
      alignedBy: PlanCalendarRideAlignmentSchema,
      lapsReadAtMs: z.number().int().nonnegative().nullable(),
      heartRate: PlanCalendarRideHeartRateSchema.nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("race"),
      planWorkoutId: UlidSchema,
      role: PlanCalendarRaceRoleSchema,
      whole: PlanCalendarWholeRideSchema,
      power: PlanCalendarRacePowerSchema.nullable(),
    })
    .strict(),
]);
export type PlanCalendarRidePlanDetail = z.infer<typeof PlanCalendarRidePlanDetailSchema>;

export const PlanCalendarRidePlanDetailParamsSchema = z
  .object({
    action: z.literal("ride-plan-detail"),
    activityId: ActivityIdSchema,
    open: z.boolean(),
  })
  .strict();

export const PlanCalendarRidePlanDetailReadSchema = z
  .object({
    status: z.literal("ride-plan-detail"),
    activityId: ActivityIdSchema,
    detail: PlanCalendarRidePlanDetailSchema,
  })
  .strict();
export type PlanCalendarRidePlanDetailRead = z.infer<typeof PlanCalendarRidePlanDetailReadSchema>;

export type PlanCalendarRideStepsDetail = Extract<PlanCalendarRidePlanDetail, { kind: "steps" }>;

export type PlanCalendarRideEvidence =
  | { readonly kind: "heart-rate"; readonly heartRate: PlanCalendarRideHeartRate }
  | { readonly kind: "length" }
  | { readonly kind: "steps" };

export function ridePlanEvidence(detail: PlanCalendarRideStepsDetail): PlanCalendarRideEvidence {
  if (detail.heartRate !== null) return { kind: "heart-rate", heartRate: detail.heartRate };
  return ridePowerOverTime(detail.alignedBy.chart) ? { kind: "steps" } : { kind: "length" };
}
