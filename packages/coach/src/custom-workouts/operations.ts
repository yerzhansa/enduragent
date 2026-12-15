import type {
  CustomWorkoutsOperations,
  CustomWorkoutsParams,
  CustomWorkoutsResult,
} from "@enduragent/coach-contract";
import { recordUsageEvent } from "@enduragent/core";
import { keepChanged, restoreChanged } from "./changed.js";
import { customWorkoutLedger } from "./ledger.js";
import {
  CalendarUnreachable,
  openCustomWorkout,
  readCustomWorkouts,
  type CustomWorkoutCalendar,
} from "./read.js";
import { removeCustomWorkout } from "./remove.js";

const GONE = { status: "refused", reason: "gone" } as const;

/** The custom_workouts call of the window: read, open, keep, restore and remove. */
export function createCustomWorkouts(input: {
  readonly dataDir: string;
  readonly calendar: () => CustomWorkoutCalendar | null;
}): CustomWorkoutsOperations {
  const ledger = customWorkoutLedger(input.dataDir);

  async function act(
    calendar: CustomWorkoutCalendar,
    request: CustomWorkoutsParams,
  ): Promise<CustomWorkoutsResult> {
    if (request.action === "read") {
      const { oldest, newest } = request;
      return { status: "read", workouts: await readCustomWorkouts(calendar, ledger, { oldest, newest }) };
    }
    const { eventId } = request;
    if (request.action === "open") {
      const workout = await openCustomWorkout(calendar, ledger, eventId);
      if (workout === null) return GONE;
      recordUsageEvent({ name: "calendar_custom_opened" });
      return { status: "opened", workout };
    }
    const outcome =
      request.action === "keep"
        ? await keepChanged(calendar, ledger, eventId)
        : request.action === "restore"
          ? await restoreChanged(calendar, ledger, eventId)
          : await removeCustomWorkout(calendar, ledger, eventId);
    return outcome === "gone" ? GONE : { status: outcome };
  }

  return {
    async custom_workouts(request) {
      const calendar = input.calendar();
      if (calendar === null) return { status: "refused", reason: "not-connected" };
      try {
        return await act(calendar, request);
      } catch (error) {
        if (error instanceof CalendarUnreachable || error instanceof TypeError)
          return { status: "refused", reason: "unreachable" };
        throw error;
      }
    },
  };
}
