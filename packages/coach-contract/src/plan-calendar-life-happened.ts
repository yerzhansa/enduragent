import { z } from "zod";
import { LifeHappenedOptionSchema, LifeHappenedTapSchema } from "./life-happened.js";
import { PlanChangeIntervalsSchema } from "./plan-change-intervals.js";

const UlidSchema = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/u);
const DateKeySchema = z.number().int().min(10101).max(99991231);
const SecondsSchema = z.number().int().min(0).max(31_536_000);
const DraftWorkoutIdSchema = z.string().min(1).max(128);

export const PlanCalendarLifeHappenedParamsSchema = z
  .object({
    action: z.literal("life-happened"),
    planId: UlidSchema,
    expectedVersion: z.number().int().positive(),
    workoutId: DraftWorkoutIdSchema,
    option: LifeHappenedTapSchema,
  })
  .strict();
export type PlanCalendarLifeHappenedParams = z.infer<typeof PlanCalendarLifeHappenedParamsSchema>;

export const PlanCalendarLifeHappenedResultSchemas = [
  z
    .object({
      status: z.literal("life-happened-applied"),
      changeId: UlidSchema,
      version: z.number().int().positive(),
      intervals: PlanChangeIntervalsSchema,
    })
    .strict(),
  z.object({ status: z.literal("life-happened-confirm"), changeId: UlidSchema }).strict(),
] as const;

export const PlanCalendarLifeHappenedNowSchema = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("ride"), name: z.string().min(1).max(512), durationS: SecondsSchema })
    .strict(),
  z.object({ kind: z.literal("rest") }).strict(),
  z.object({ kind: z.literal("pool") }).strict(),
]);
export type PlanCalendarLifeHappenedNow = z.infer<typeof PlanCalendarLifeHappenedNowSchema>;

const KeepEasyWindowSchema = z
  .object({ startDateKey: DateKeySchema, endDateKey: DateKeySchema })
  .strict();

export const PlanCalendarLifeHappenedSchema = z
  .object({
    dateKey: DateKeySchema,
    workoutId: DraftWorkoutIdSchema,
    planWorkoutId: UlidSchema.nullable(),
    original: z
      .object({
        name: z.string().min(1).max(512),
        durationS: SecondsSchema,
        kind: z.enum(["hard", "endurance", "long", "easy", "ftp-test"]),
      })
      .strict(),
    options: z.array(LifeHappenedOptionSchema).max(3),
    applied: z
      .object({
        changeId: UlidSchema,
        option: LifeHappenedOptionSchema,
        now: PlanCalendarLifeHappenedNowSchema,
        intervals: PlanChangeIntervalsSchema,
        undo: z.boolean(),
        keepEasyOffer: KeepEasyWindowSchema.nullable(),
      })
      .strict()
      .nullable(),
    confirm: z.boolean(),
    pendingChangeId: UlidSchema.nullable(),
  })
  .strict();
export type PlanCalendarLifeHappened = z.infer<typeof PlanCalendarLifeHappenedSchema>;

export const PlanCalendarKeepingEasySchema = KeepEasyWindowSchema.extend({
  changeId: UlidSchema,
  pendingChangeId: UlidSchema.nullable(),
}).strict();
export type PlanCalendarKeepingEasy = z.infer<typeof PlanCalendarKeepingEasySchema>;

export const PlanCalendarWasPlannedSchema = z
  .object({
    dateKey: DateKeySchema,
    planWorkoutId: UlidSchema.nullable(),
    name: z.string().min(1).max(512),
    durationS: SecondsSchema,
  })
  .strict();
export type PlanCalendarWasPlanned = z.infer<typeof PlanCalendarWasPlannedSchema>;
