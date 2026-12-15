import type { CustomWorkoutLedger } from "./ledger.js";
import {
  CalendarUnreachable,
  findCustomWorkout,
  versionOf,
  type CustomWorkoutCalendar,
} from "./read.js";

/** A custom workout changed in intervals.icu: keep that version, or restore the athlete's. */
export type ChangedOutcome = "kept" | "restored" | "gone";

export async function keepChanged(
  calendar: CustomWorkoutCalendar,
  ledger: CustomWorkoutLedger,
  eventId: number,
): Promise<ChangedOutcome> {
  const event = await findCustomWorkout(calendar, eventId);
  if (event === null) return "gone";
  await ledger.keep({ id: event.id, externalId: event.externalId ?? null }, versionOf(event));
  return "kept";
}

export async function restoreChanged(
  calendar: CustomWorkoutCalendar,
  ledger: CustomWorkoutLedger,
  eventId: number,
): Promise<ChangedOutcome> {
  const event = await findCustomWorkout(calendar, eventId);
  const sent =
    event === null ? null : await ledger.sentAs({ id: eventId, externalId: event.externalId ?? null });
  if (sent === null) return "gone";
  const { date, name, durationSeconds, description } = sent.version;
  const response = await calendar.events.update(eventId, {
    startDateLocal: `${date}T00:00:00`,
    name,
    ...(durationSeconds === null ? {} : { movingTime: durationSeconds }),
    description: description ?? "",
  });
  if (response.ok) return "restored";
  if (response.error.kind === "NotFound") return "gone";
  throw new CalendarUnreachable("intervals.icu refused the restore.");
}
