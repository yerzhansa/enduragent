import type { PlanChangeEventSource } from "@enduragent/coach-contract";
import type { GoalEventCandidateSource } from "./plan-creation-operations.js";

/**
 * The athlete's synced intervals.icu races, from today on and nearest first,
 * offered as the Plan's goal. Plan creation keeps the first ten.
 */
export function createGoalEventCandidateSource(deps: {
  eventSources: { read(): Promise<readonly PlanChangeEventSource[]> };
  today(): string;
}): GoalEventCandidateSource {
  return {
    async read() {
      const today = deps.today();
      return (await deps.eventSources.read())
        .filter((source) => source.date >= today)
        .sort(
          (left, right) =>
            left.date.localeCompare(right.date) ||
            left.name.localeCompare(right.name) ||
            left.providerId.localeCompare(right.providerId),
        )
        .map(({ name, date }) => ({ name, date, sourceLabel: "Intervals.icu event" }));
    },
  };
}
