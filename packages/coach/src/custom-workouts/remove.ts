import { recordUsageEvent } from "@enduragent/core";
import type { CustomWorkoutLedger } from "./ledger.js";
import { CalendarUnreachable, findCustomWorkout, type CustomWorkoutCalendar } from "./read.js";

/** Removes a custom workout from intervals.icu. The Plan does not change. */
export async function removeCustomWorkout(
  calendar: CustomWorkoutCalendar,
  ledger: CustomWorkoutLedger,
  eventId: number,
): Promise<"removed" | "gone"> {
  const event = await findCustomWorkout(calendar, eventId);
  if (event === null) return "gone";
  const response = await calendar.events.delete(eventId);
  if (!response.ok && response.error.kind !== "NotFound")
    throw new CalendarUnreachable("intervals.icu refused the removal.");
  await ledger.forget({ id: eventId, externalId: event.externalId ?? null });
  recordUsageEvent({ name: "calendar_custom_removed" });
  return "removed";
}
