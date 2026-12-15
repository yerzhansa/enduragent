import { z } from "zod";
import type { CustomWorkout } from "@enduragent/coach-contract";
import { isCoachOwnedEvent } from "@enduragent/engine/sport";
import type { EventInput, Result } from "intervals-icu-api";
import { factsOf } from "../desktop-chat/workout-facts.js";
import type { CustomWorkoutLedger, CustomWorkoutVersion } from "./ledger.js";

/** The intervals.icu calendar of the connected account. */
export interface CustomWorkoutCalendar {
  readonly events: {
    list(input: { oldest: string; newest: string }): Promise<Result<unknown>>;
    get(id: number): Promise<Result<unknown>>;
    update(id: number, input: EventInput): Promise<Result<unknown>>;
    delete(id: number): Promise<Result<unknown>>;
  };
}

/** intervals.icu did not answer, or refused to. */
export class CalendarUnreachable extends Error {}

const eventSchema = z.object({
  id: z.number().int().positive(),
  startDateLocal: z.string().min(10),
  category: z.string().nullish(),
  type: z.string().nullish(),
  name: z.string().nullish(),
  movingTime: z.number().nonnegative().nullish(),
  description: z.string().nullish(),
  icuTrainingLoad: z.number().nullish(),
  workoutDoc: z.json().nullish(),
  tags: z.array(z.string()).nullish(),
  externalId: z.string().nullish(),
});
export type CalendarEvent = z.infer<typeof eventSchema>;

const SPORT: Readonly<Record<string, CustomWorkout["sport"]>> = {
  Ride: "cycling",
  VirtualRide: "cycling",
  WeightTraining: "strength",
};

const isCustom = (event: CalendarEvent) =>
  event.category === "WORKOUT" && SPORT[event.type ?? ""] !== undefined && isCoachOwnedEvent(event);

function answered(response: Result<unknown>): unknown {
  if (!response.ok) throw new CalendarUnreachable("intervals.icu refused the read.");
  return response.value;
}

export function versionOf(event: CalendarEvent): CustomWorkoutVersion {
  return {
    date: event.startDateLocal.slice(0, 10),
    name: event.name ?? "",
    durationSeconds: event.movingTime ?? null,
    description: event.description?.replace(/\r\n/g, "\n") ?? null,
  };
}

const sameVersion = (left: CustomWorkoutVersion, right: CustomWorkoutVersion) =>
  left.date === right.date &&
  left.name === right.name &&
  left.durationSeconds === right.durationSeconds &&
  (left.description ?? "").trim() === (right.description ?? "").trim();

const factsOfVersion = (version: CustomWorkoutVersion, trainingLoad: number | null) =>
  factsOf({ ...version, trainingLoad, structure: null });

async function customWorkout(
  event: CalendarEvent,
  ledger: CustomWorkoutLedger,
): Promise<CustomWorkout> {
  const workout = { id: event.id, externalId: event.externalId ?? null };
  const sent = await ledger.sentAs(workout);
  const now = versionOf(event);
  const trainingLoad = event.icuTrainingLoad ?? null;
  const isChanged = sent !== null && !sameVersion(sent.version, now);
  return {
    eventId: event.id,
    sport: SPORT[event.type ?? ""] ?? "cycling",
    facts: factsOf({ ...now, trainingLoad, structure: event.workoutDoc ?? null }),
    changed: isChanged ? { yours: factsOfVersion(sent.version, trainingLoad) } : null,
    replaces: sent?.replaces ?? null,
  };
}

/** Custom workouts on these days, with or without a Plan. Plan workouts are not custom. */
export async function readCustomWorkouts(
  calendar: CustomWorkoutCalendar,
  ledger: CustomWorkoutLedger,
  days: { readonly oldest: string; readonly newest: string },
): Promise<CustomWorkout[]> {
  const listed = z.array(eventSchema).parse(answered(await calendar.events.list(days)));
  const custom = listed
    .filter(isCustom)
    .sort((left, right) => left.startDateLocal.localeCompare(right.startDateLocal) || left.id - right.id);
  return Promise.all(custom.map((event) => customWorkout(event, ledger)));
}

/** The custom workout with this id, or null when it is gone or is not a custom workout. */
export async function findCustomWorkout(
  calendar: CustomWorkoutCalendar,
  eventId: number,
): Promise<CalendarEvent | null> {
  const response = await calendar.events.get(eventId);
  if (!response.ok && response.error.kind === "NotFound") return null;
  const event = eventSchema.parse(answered(response));
  return event.id === eventId && isCustom(event) ? event : null;
}

export async function openCustomWorkout(
  calendar: CustomWorkoutCalendar,
  ledger: CustomWorkoutLedger,
  eventId: number,
): Promise<CustomWorkout | null> {
  const event = await findCustomWorkout(calendar, eventId);
  return event === null ? null : customWorkout(event, ledger);
}
