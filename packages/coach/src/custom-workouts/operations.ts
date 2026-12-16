import type {
  CustomWorkoutsOperations,
  CustomWorkoutsParams,
  CustomWorkoutsResult,
} from "@enduragent/coach-contract";
import { recordUsageEvent } from "@enduragent/core";
import { GONE, keepChanged, restoreChanged } from "./changed.js";
import { customWorkoutLedger } from "./ledger.js";
import {
  CalendarUnreachable,
  openCustomWorkout,
  readCustomWorkouts,
  type CustomWorkoutCalendar,
} from "./read.js";
import { removeCustomWorkout } from "./remove.js";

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
      return {
        status: "read",
        workouts: await readCustomWorkouts(calendar, ledger, { oldest, newest }),
      };
    }
    const { eventId } = request;
    if (request.action === "open") {
      const workout = await openCustomWorkout(calendar, ledger, eventId);
      if (workout === null) return GONE;
      recordUsageEvent({ name: "calendar_custom_opened" });
      return { status: "opened", workout };
    }
    if (request.action === "keep") return keepChanged(calendar, ledger, eventId, request.seen);
    if (request.action === "restore")
      return restoreChanged(calendar, ledger, eventId, request.seen);
    const outcome = await removeCustomWorkout(calendar, ledger, eventId);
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
