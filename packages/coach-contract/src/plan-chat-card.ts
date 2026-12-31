import { z } from "zod";
import {
  ActivePlanReadModelSchema,
  PLAN_UPCOMING_NOTES_MAX,
  PlanUpcomingNoteSchema,
  PlanWorkoutReadModelSchema,
} from "./planning-read.js";

const PlanEntityIdSchema = z.string().min(1).max(256);

export const PlanHandoffSuggestionSchema = z
  .object({
    kind: z.enum(["plan_question", "plan_change", "plan_creation"]),
    title: z.string().min(1).max(500),
    intent: z.string().min(1).max(20_000),
    requestedDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/u)
      .optional(),
  })
  .strict();
export type PlanHandoffSuggestion = z.infer<typeof PlanHandoffSuggestionSchema>;

export const PlanReferenceSelectionSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("active_plan_summary"),
      planId: PlanEntityIdSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("current_week"),
      planId: PlanEntityIdSchema,
      weekNumber: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("workout_detail"),
      planId: PlanEntityIdSchema,
      workoutId: PlanEntityIdSchema,
    })
    .strict(),
]);
export type PlanReferenceSelection = z.infer<typeof PlanReferenceSelectionSchema>;

export const RequestPlanReferenceInputSchema = z
  .object({
    kind: z.enum(["active_plan_summary", "current_week", "workout_detail"]),
    workoutId: PlanEntityIdSchema.optional().describe(
      "The exact workoutId from a prior result. Required for workout_detail; leave it out for the other kinds.",
    ),
  })
  .strict();
export type RequestPlanReferenceInput = z.infer<typeof RequestPlanReferenceInputSchema>;

export const PlanReferenceToolResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("unavailable"),
      reason: z.enum(["no-plan", "outside-plan-dates", "workout-not-found"]),
      upcomingNotes: z.array(PlanUpcomingNoteSchema).max(PLAN_UPCOMING_NOTES_MAX).optional(),
      upcomingNotesLeftOut: z.number().int().nonnegative().optional(),
    })
    .strict(),
  z
    .object({
      status: z.literal("ready"),
      selection: PlanReferenceSelectionSchema,
      plan: ActivePlanReadModelSchema,
      workout: PlanWorkoutReadModelSchema.nullable(),
    })
    .strict(),
]);
