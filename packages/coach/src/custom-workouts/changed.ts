import type { CustomWorkoutsResult } from "@enduragent/coach-contract";
import type { CustomWorkoutLedger } from "./ledger.js";
import {
  CalendarUnreachable,
  customWorkout,
  findCustomWorkout,
  seenOf,
  versionOf,
  type CalendarEvent,
  type CustomWorkoutCalendar,
} from "./read.js";

export const GONE = { status: "refused", reason: "gone" } as const;

type ChangedResult = Extract<
  CustomWorkoutsResult,
  { status: "kept" | "restored" | "changed" | "refused" }
>;

async function current(
  calendar: CustomWorkoutCalendar,
  ledger: CustomWorkoutLedger,
  eventId: number,
) {
  const event = await findCustomWorkout(calendar, eventId);
  if (event === null) return null;
  const workout = { id: event.id, externalId: event.externalId ?? null };
  return { event, workout, sent: await ledger.sentAs(workout) };
}

const changedSince = async (event: CalendarEvent, ledger: CustomWorkoutLedger) =>
  ({ status: "changed", workout: await customWorkout(event, ledger) }) as const;

export async function keepChanged(
  calendar: CustomWorkoutCalendar,
  ledger: CustomWorkoutLedger,
  eventId: number,
  seen: string,
): Promise<ChangedResult> {
  const found = await current(calendar, ledger, eventId);
  if (found === null) return GONE;
  const { event, workout, sent } = found;
  const now = versionOf(event);
  if (sent === null || seenOf(now, sent.version) !== seen) return changedSince(event, ledger);
  await ledger.keep(workout, now);
  return { status: "kept", workout: await customWorkout(event, ledger) };
}

export async function restoreChanged(
  calendar: CustomWorkoutCalendar,
  ledger: CustomWorkoutLedger,
  eventId: number,
  seen: string,
): Promise<ChangedResult> {
  const found = await current(calendar, ledger, eventId);
  if (found === null || found.sent === null) return GONE;
  const { event, sent } = found;
  if (seenOf(versionOf(event), sent.version) !== seen) return changedSince(event, ledger);
  const { date, name, durationSeconds, description } = sent.version;
  const startDateLocal = `${date}T00:00:00`;
  const response = await calendar.events.update(eventId, {
    startDateLocal,
    name,
    ...(durationSeconds === null ? {} : { movingTime: durationSeconds }),
    description: description ?? "",
  });
  if (!response.ok) {
    if (response.error.kind === "NotFound") return GONE;
    throw new CalendarUnreachable("intervals.icu refused the restore.");
  }
  const written = {
    ...event,
    startDateLocal,
    name,
    movingTime: durationSeconds,
    description,
    workoutDoc: null,
  };
  return { status: "restored", workout: await customWorkout(written, ledger) };
}
