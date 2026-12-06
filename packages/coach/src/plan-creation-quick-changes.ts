import {
  PLAN_CREATION_QUICK_CHANGES,
  type PlanCreationCardDraft,
  type PlanCreationQuickChange,
} from "@enduragent/coach-contract";
import { addCivilDays } from "@enduragent/engine/sport";
import { hardSessionsPerWeek, type PlanCreationBuildInputs } from "./plan-creation-draft.js";
import type { PlanCreationInputValue } from "./plan-creation-input.js";

const LONGEST_RIDE_CAP_HOURS = 8;
const LONGER_BY_HOURS = 0.5;

export function quickChangeInput(
  change: PlanCreationQuickChange,
  inputs: PlanCreationBuildInputs,
  draft: PlanCreationCardDraft,
  eventDate: string | null,
): PlanCreationInputValue | null {
  switch (change) {
    case "one-less-hard-day": {
      const fewer = Math.min(3, hardSessionsPerWeek(draft) - 1);
      return fewer === 1 || fewer === 2 || fewer === 3
        ? { key: "overrides", value: { ...inputs.overrides, maxHardSessionsPerWeek: fewer } }
        : null;
    }
    case "longer-weekend-ride": {
      const { week } = inputs;
      const longest = week.longestWorkoutHours + LONGER_BY_HOURS;
      return longest <= Math.min(LONGEST_RIDE_CAP_HOURS, week.weeklyHoursLimit)
        ? {
            key: "week",
            value: { ...week, longestWorkoutHours: longest, source: { kind: "athlete" } },
          }
        : null;
    }
    case "start-a-week-later": {
      const start = addCivilDays(draft.start, 7);
      return eventDate !== null && start > eventDate
        ? null
        : { key: "overrides", value: { ...inputs.overrides, start } };
    }
  }
}

export function availableQuickChanges(
  inputs: PlanCreationBuildInputs,
  draft: PlanCreationCardDraft,
  eventDate: string | null,
): PlanCreationQuickChange[] {
  return PLAN_CREATION_QUICK_CHANGES.filter(
    (change) => quickChangeInput(change, inputs, draft, eventDate) !== null,
  );
}
