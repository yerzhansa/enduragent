import type { CalendarViewState } from "./controller";
import { customDateKey, rangeDates, shownWorkout } from "./grid";

export type WorkoutOpenRequest =
  | {
      readonly planWorkoutId: string;
      readonly dateKey: number;
      readonly show: "sheet" | "week";
    }
  | {
      readonly customName: string;
      readonly dateKey: number;
      readonly show: "sheet" | "week";
    };

export interface WorkoutOpener {
  request(request: WorkoutOpenRequest): void;
  cancel(): void;
  observe(state: CalendarViewState): void;
}

export function createWorkoutOpener(deps: {
  showWeekOf(dateKey: number): void;
  openCard(planId: string, planWorkoutId: string): void;
  openChange(planId: string, planWorkoutId: string): void;
  openCustom(eventId: number): void;
}): WorkoutOpener {
  let opening: WorkoutOpenRequest | null = null;
  return {
    request(request) {
      opening = request;
    },
    cancel() {
      opening = null;
    },
    observe(state) {
      if (opening === null || state.kind === "loading") return;
      if (state.kind === "ready" && state.refresh === "refreshing") return;
      const request = opening;
      opening = null;
      if (state.kind !== "ready" || state.refresh !== "idle") return;
      const plan = state.read.plan;
      const workout =
        "planWorkoutId" in request
          ? plan?.workouts.find((entry) => entry.id === request.planWorkoutId)
          : undefined;
      const dateKey = workout?.dateKey ?? request.dateKey;
      const shown = rangeDates(state.range);
      if (dateKey < shown.startDateKey || dateKey > shown.endDateKey) {
        opening = request;
        deps.showWeekOf(dateKey);
        return;
      }
      if ("customName" in request) {
        if (request.show === "week") return;
        const custom = state.custom?.kind === "read" ? state.custom.workouts : [];
        const found = custom.find(
          (entry) => customDateKey(entry) === dateKey && entry.facts.name === request.customName,
        );
        if (found !== undefined) deps.openCustom(found.eventId);
        else if (state.custom?.kind === "loading" || state.custom?.readingAgain === true)
          opening = request;
        return;
      }
      if (plan == null || workout === undefined || request.show === "week") return;
      if (!shownWorkout(workout)) return;
      if (workout.copy.kind === "changed-in-intervals") deps.openChange(plan.planId, workout.id);
      else deps.openCard(plan.planId, workout.id);
    },
  };
}
