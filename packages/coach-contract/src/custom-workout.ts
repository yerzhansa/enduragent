import { z } from "zod";
import { TimelineLocalDaySchema } from "./coach-timeline.js";
import { WorkoutFactsSchema } from "./desktop-chat.js";

const EventId = z.number().int().positive();

export const CustomWorkoutSchema = z
  .object({
    eventId: EventId,
    sport: z.enum(["cycling", "strength"]),
    facts: WorkoutFactsSchema,
    changed: z.object({ yours: WorkoutFactsSchema }).strict().nullable(),
    replaces: z
      .object({ planWorkoutId: z.string().min(1).max(64), name: z.string().min(1).max(512) })
      .strict()
      .nullable(),
  })
  .strict();
export type CustomWorkout = z.infer<typeof CustomWorkoutSchema>;

export const CustomWorkoutsParamsSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("read"),
      oldest: TimelineLocalDaySchema,
      newest: TimelineLocalDaySchema,
    })
    .strict()
    .refine(({ oldest, newest }) => oldest <= newest),
  z.object({ action: z.enum(["open", "keep", "restore", "remove"]), eventId: EventId }).strict(),
]);
export type CustomWorkoutsParams = z.infer<typeof CustomWorkoutsParamsSchema>;

export const CustomWorkoutsResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("read"), workouts: z.array(CustomWorkoutSchema) }).strict(),
  z.object({ status: z.literal("opened"), workout: CustomWorkoutSchema }).strict(),
  z.object({ status: z.enum(["kept", "restored", "removed"]) }).strict(),
  z
    .object({
      status: z.literal("refused"),
      reason: z.enum(["not-connected", "unreachable", "gone"]),
    })
    .strict(),
]);
export type CustomWorkoutsResult = z.infer<typeof CustomWorkoutsResultSchema>;

export function customWorkoutsRpcRegistry<None extends z.ZodType>(noEvent: None) {
  return {
    custom_workouts: {
      wireName: "custom_workouts",
      requestSchema: CustomWorkoutsParamsSchema,
      responseSchema: CustomWorkoutsResultSchema,
      eventSchema: noEvent,
    },
  } as const;
}

export interface CustomWorkoutsOperations {
  custom_workouts(request: CustomWorkoutsParams): Promise<CustomWorkoutsResult>;
}
