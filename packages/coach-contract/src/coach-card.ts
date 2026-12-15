import { z } from "zod";
import { canonicalTranscriptTimestamp } from "./transcript-page.js";

const Iso = z.string().refine(canonicalTranscriptTimestamp);
const UlidSchema = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/u);
const ActivityIdSchema = z.string().regex(/^[0-9a-f]{64}$/u);
const LocalDaySchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u);
const SecondsSchema = z.number().int().min(0).max(31_536_000);
const NameSchema = z.string().min(1).max(512);

export const CoachCardIdSchema = z.string().regex(/^card:[a-z-]{1,32}:[0-9A-Za-z:-]{1,96}$/u);

export const RideDebriefCardSchema = z
  .object({
    cardType: z.literal("ride-debrief"),
    activityId: ActivityIdSchema,
    title: z
      .object({
        name: NameSchema.nullable(),
        durationS: SecondsSchema.nullable(),
        distanceM: z.number().min(0).max(10_000_000).nullable(),
      })
      .strict(),
    facts: z
      .object({
        load: z.number().int().min(0).max(10_000).nullable(),
        intensity: z.number().min(0).max(10).nullable(),
        averagePowerW: z.number().int().min(0).max(20_000).nullable(),
        averageHeartRateBpm: z.number().int().min(0).max(500).nullable(),
      })
      .strict(),
    body: z.string().min(1).max(3_000),
    actions: z.tuple([z.literal("open-activity-review")]),
  })
  .strict();
export type RideDebriefCard = z.infer<typeof RideDebriefCardSchema>;

export const MorningCheckFactsSchema = z
  .object({
    hrv: z
      .object({
        ms: z.number().int().min(1).max(500),
        changePercent: z.number().int().min(-100).max(1_000).nullable(),
      })
      .strict()
      .nullable(),
    sleepS: SecondsSchema.nullable(),
    form: z.number().int().min(-500).max(500).nullable(),
    restingHeartRateBpm: z.number().int().min(1).max(300).nullable(),
  })
  .strict();
export type MorningCheckFacts = z.infer<typeof MorningCheckFactsSchema>;

export const CoachCardWorkoutSchema = z
  .object({ planWorkoutId: UlidSchema, name: NameSchema, durationS: SecondsSchema.nullable() })
  .strict();
export type CoachCardWorkout = z.infer<typeof CoachCardWorkoutSchema>;

export const MorningCheckCardSchema = z
  .object({
    cardType: z.literal("morning-check"),
    localDay: LocalDaySchema,
    workout: CoachCardWorkoutSchema,
    facts: MorningCheckFactsSchema,
    body: z.string().min(1).max(1_000).nullable(),
    actions: z.tuple([z.literal("ride-as-planned"), z.literal("make-it-easier")]),
  })
  .strict();
export type MorningCheckCard = z.infer<typeof MorningCheckCardSchema>;

const WorkoutCountSchema = z
  .object({ done: z.number().int().min(0).max(500), counted: z.number().int().min(0).max(500) })
  .strict();

export const CoachCardDayWorkoutSchema = z
  .object({ localDay: LocalDaySchema, name: NameSchema, durationS: SecondsSchema.nullable() })
  .strict();
export type CoachCardDayWorkout = z.infer<typeof CoachCardDayWorkoutSchema>;

export const MissedWorkoutCardSchema = z
  .object({
    cardType: z.literal("missed-workout"),
    localDay: LocalDaySchema,
    workouts: z.array(CoachCardWorkoutSchema).min(1).max(8),
    week: WorkoutCountSchema.nullable(),
    next: CoachCardDayWorkoutSchema.nullable(),
    actions: z.tuple([z.literal("move-it"), z.literal("drop-it"), z.literal("swap-it")]),
  })
  .strict();
export type MissedWorkoutCard = z.infer<typeof MissedWorkoutCardSchema>;

export const WeekReviewFactsSchema = z
  .object({
    workouts: WorkoutCountSchema.nullable(),
    time: z.object({ doneS: SecondsSchema, plannedS: SecondsSchema }).strict().nullable(),
    load: z.number().int().min(0).max(100_000).nullable(),
    form: z
      .object({
        first: z.number().int().min(-500).max(500),
        last: z.number().int().min(-500).max(500),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type WeekReviewFacts = z.infer<typeof WeekReviewFactsSchema>;

export const WeekReviewCardSchema = z
  .object({
    cardType: z.literal("week-review"),
    planId: UlidSchema,
    week: z.number().int().min(1).max(520),
    startDay: LocalDaySchema,
    endDay: LocalDaySchema,
    facts: WeekReviewFactsSchema,
    nextWeek: z
      .object({
        startDay: LocalDaySchema,
        workouts: z.array(CoachCardDayWorkoutSchema).max(3),
      })
      .strict(),
    body: z.string().min(1).max(1_500).nullable(),
    actions: z.tuple([z.literal("open-calendar"), z.literal("ask-about-next-week")]),
  })
  .strict();
export type WeekReviewCard = z.infer<typeof WeekReviewCardSchema>;

export const SyncProblemCardSchema = z
  .object({
    cardType: z.literal("sync-problem"),
    cause: z.enum(["sign-in-rejected", "not-syncing"]),
    lastGoodSyncAt: Iso.nullable(),
  })
  .strict();
export type SyncProblemCard = z.infer<typeof SyncProblemCardSchema>;

const WorkoutCardWorkoutSchema = z
  .object({
    change: z.enum(["create", "change", "delete"]),
    name: NameSchema,
    date: LocalDaySchema,
    durationS: SecondsSchema,
  })
  .strict();

export const WorkoutCardSchema = z
  .object({
    cardType: z.literal("workout"),
    workouts: z.array(WorkoutCardWorkoutSchema).min(1),
  })
  .strict();
export type WorkoutCard = z.infer<typeof WorkoutCardSchema>;

export const KnownCoachCardSchema = z.discriminatedUnion("cardType", [
  RideDebriefCardSchema,
  MorningCheckCardSchema,
  MissedWorkoutCardSchema,
  WeekReviewCardSchema,
  SyncProblemCardSchema,
  WorkoutCardSchema,
]);
export type KnownCoachCard = z.infer<typeof KnownCoachCardSchema>;

export const PlanChangeWorkoutBeforeSchema = z
  .object({ date: LocalDaySchema.nullable(), name: NameSchema, minutes: z.number().int().min(0) })
  .strict();

export const KnownCoachCardResolutionSchema = z.discriminatedUnion("answer", [
  z
    .object({
      answer: z.literal("ride-as-planned"),
      workout: CoachCardWorkoutSchema,
    })
    .strict(),
  z
    .object({
      answer: z.literal("not-now"),
      changeId: UlidSchema,
      workout: PlanChangeWorkoutBeforeSchema,
    })
    .strict(),
  z.object({ answer: z.literal("synced-again") }).strict(),
  z
    .object({
      answer: z.enum(["workout-sent", "workout-canceled"]),
      workouts: z
        .array(
          WorkoutCardWorkoutSchema.extend({
            sent: z.union([z.boolean(), z.literal("unknown")]),
            isTwice: z.literal(true).optional(),
          }).strict(),
        )
        .min(1),
    })
    .strict(),
]);
export type KnownCoachCardResolution = z.infer<typeof KnownCoachCardResolutionSchema>;

const LooseObjectSchema = z.record(z.string(), z.unknown());

export const TimelineCardEntrySchema = z
  .object({
    kind: z.literal("card"),
    recordedAt: Iso,
    cardId: CoachCardIdSchema,
    card: LooseObjectSchema,
  })
  .strict();

export const TimelineCardResolvedEntrySchema = z
  .object({
    kind: z.literal("card-resolved"),
    recordedAt: Iso,
    cardId: CoachCardIdSchema,
    resolution: LooseObjectSchema,
  })
  .strict();

export function rideDebriefCardId(activityId: string): string {
  return `card:ride-debrief:${activityId}`;
}

export function morningCheckCardId(localDay: string): string {
  return `card:morning-check:${localDay}`;
}

export function missedWorkoutCardId(localDay: string): string {
  return `card:missed-workout:${localDay}`;
}

export function weekReviewCardId(planId: string, week: number): string {
  return `card:week-review:${planId}:${week}`;
}

export const SYNC_PROBLEM_CARD_PREFIX = "card:sync-problem:";

export function syncProblemCardId(firstFailureMs: number): string {
  return `${SYNC_PROBLEM_CARD_PREFIX}${firstFailureMs}`;
}

export function workoutCardId(setId: string): string {
  return `card:workout:${setId}`;
}

export function planChangeCardId(changeId: string): string {
  return `card:plan-change:${changeId}`;
}

export const AnswerCoachCardRpcParamsSchema = z.discriminatedUnion("answer", [
  z.object({ answer: z.literal("ride-as-planned"), localDay: LocalDaySchema }).strict(),
  z.object({ answer: z.literal("not-now"), changeId: UlidSchema }).strict(),
]);
export type AnswerCoachCardRpcParams = z.infer<typeof AnswerCoachCardRpcParamsSchema>;
