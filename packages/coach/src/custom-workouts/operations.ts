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
  const running = new Map<number, Promise<void>>();

  function oneAtATime<T>(eventId: number, run: () => Promise<T>): Promise<T> {
    const result = (running.get(eventId) ?? Promise.resolve()).then(run);
    const settled = Promise.allSettled([result]).then(() => {
      if (running.get(eventId) === settled) running.delete(eventId);
    });
    running.set(eventId, settled);
    return result;
  }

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
    if (request.action === "keep")
      return oneAtATime(eventId, () => keepChanged(calendar, ledger, eventId, request.seen));
    if (request.action === "restore")
      return oneAtATime(eventId, () => restoreChanged(calendar, ledger, eventId, request.seen));
    const outcome = await oneAtATime(eventId, () => removeCustomWorkout(calendar, ledger, eventId));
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
