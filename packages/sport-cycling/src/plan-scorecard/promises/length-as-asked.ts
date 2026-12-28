import { daysFrom, DAYS_IN_A_WEEK } from "../civil-date.js";
import { appPromise, judged, notApplicable, weekPlace } from "../outcome.js";
import type { ScorecardPlan } from "../plan.js";
import type { CheckResult, EvidenceSource, PlanCheck } from "../result.js";

function lengthIs(plan: ScorecardPlan, expected: number, source: EvidenceSource): CheckResult {
  const last = plan.weeks.at(-1);
  const measured = plan.weeks.length;
  if (last === undefined) return notApplicable("The plan has no weeks.");
  if (measured === expected) return judged([], 1);
  return judged(
    [
      {
        place: weekPlace(last),
        problem: "the plan ends in the wrong week",
        measured,
        expected: { atLeast: expected, atMost: expected },
        unit: "weeks",
        source,
      },
    ],
    1,
  );
}

export const lengthAsAsked: PlanCheck = {
  id: "length-as-asked",
  tier: "promise",
  safety: false,
  statement:
    "The plan lasts the weeks the athlete chose, or ends in the week of an event that is close enough.",
  run: (plan, { goal }, thresholds) => {
    if (goal.kind === "focus")
      return lengthIs(plan, goal.weeks, {
        kind: "athlete-answer",
        answer: `a plan of ${goal.weeks} weeks`,
      });
    const first = plan.weeks.at(0);
    if (first === undefined) return notApplicable("The plan has no weeks.");
    const weeksToEvent = Math.floor(daysFrom(first.start, goal.date) / DAYS_IN_A_WEEK) + 1;
    return weeksToEvent > thresholds.promises.longestEventPlan.value
      ? notApplicable("The event is too far away for a plan that ends with it.")
      : lengthIs(plan, weeksToEvent, appPromise("creation-draft-builder.test.ts"));
  },
};
