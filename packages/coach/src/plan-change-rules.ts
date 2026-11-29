import type { PlanCreationDraft, StoredPlanChangeIntent } from "@enduragent/coach-contract";

export function supportingEventRules(draft: PlanCreationDraft) {
  const answers = draft.answeredSummaries.map((summary) => summary.answer);
  const availability = answers.find((answer) => answer.kind === "availability");
  const restriction = answers.find((answer) => answer.kind === "restriction");
  if (availability === undefined || restriction === undefined)
    throw new Error("The Plan snapshot is missing confirmed training limits.");
  const commitments = answers.find((answer) => answer.kind === "commitments");
  return {
    availability,
    restriction: restriction.restriction,
    commitments: commitments?.commitments ?? { kind: "none" as const },
  };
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
