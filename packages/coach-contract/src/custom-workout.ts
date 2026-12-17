import { z } from "zod";
import { TimelineLocalDaySchema } from "./coach-timeline.js";
import { WorkoutFactsSchema } from "./desktop-chat.js";

const EventId = z.number().int().positive();
const Seen = z.string().min(1).max(128);

export const CustomWorkoutSchema = z
  .object({
    eventId: EventId,
    sport: z.enum(["cycling", "strength"]),
    facts: WorkoutFactsSchema,
    changed: z.object({ yours: WorkoutFactsSchema, seen: Seen }).strict().nullable(),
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
  z.object({ action: z.enum(["open", "remove"]), eventId: EventId }).strict(),
  z.object({ action: z.enum(["keep", "restore"]), eventId: EventId, seen: Seen }).strict(),
]);
export type CustomWorkoutsParams = z.infer<typeof CustomWorkoutsParamsSchema>;

export const CustomWorkoutsResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("read"), workouts: z.array(CustomWorkoutSchema) }).strict(),
  z.object({ status: z.literal("opened"), workout: CustomWorkoutSchema }).strict(),
  z
    .object({ status: z.enum(["kept", "restored", "changed"]), workout: CustomWorkoutSchema })
    .strict(),
  z.object({ status: z.literal("removed") }).strict(),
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
