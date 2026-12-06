import type { PlanChangeEventSource } from "@enduragent/coach-contract";
import type { GoalEventCandidateSource } from "./plan-creation-operations.js";

const PRIORITIES = { RACE_A: "A", RACE_B: "B", RACE_C: "C" } as const;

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
        .map(({ name, date, category }) => ({ name, date, priority: PRIORITIES[category] }));
    },
  };
}
