import type { PlanCreationDraft, StoredPlanChangeIntent } from "@enduragent/coach-contract";
import type { CreationLimits } from "@enduragent/sport-cycling";
import { draftLimitsOf } from "./draft-limits.js";

export function supportingEventRules(draft: PlanCreationDraft): CreationLimits {
  const { availability, rules } = draftLimitsOf(draft);
  return { availability, rules };
}

export function planChangeRules(
  draft: PlanCreationDraft,
  applied: readonly StoredPlanChangeIntent[],
) {
  return {
    ...supportingEventRules(draft),
    changes: applied.flatMap((intent) => {
      switch (intent.kind) {
        case "weekday-duration":
        case "weekday-unavailable":
        case "hard-weekday":
        case "weekly-duration":
        case "longest-workout":
          return [intent];
        default:
          return [];
      }
    }),
  };
}
