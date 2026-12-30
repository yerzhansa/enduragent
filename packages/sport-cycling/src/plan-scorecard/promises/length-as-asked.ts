import { daysFrom, DAYS_IN_A_WEEK } from "../civil-date.js";
import { appPromise, judged, WHOLE_PLAN } from "../outcome.js";
import type { ScorecardPlan } from "../plan.js";
import type { CheckResult, EvidenceSource, ExpectedRange, PlanCheck } from "../result.js";

const exactly = (weeks: number): ExpectedRange => ({ atLeast: weeks, atMost: weeks });

function lengthIs(
  plan: ScorecardPlan,
  expected: ExpectedRange,
  source: EvidenceSource,
): CheckResult {
  const measured = plan.weeks.length;
  if (measured === expected.atLeast) return judged([], 1);
  return judged(
    [
      {
        place: WHOLE_PLAN,
        problem: "the plan does not have the length it should",
        measured,
        expected,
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
    "The plan lasts the weeks the athlete chose, ends in the week of an event that is close enough, or is a base plan of 12 weeks when the event is far away.",
  run: (plan, { goal }, thresholds) => {
    if (goal.kind === "focus")
      return lengthIs(plan, exactly(goal.weeks), {
        kind: "athlete-answer",
        answer: `a plan of ${goal.weeks} weeks`,
      });
    const { longestEventPlan, basePlanBeforeAFarEvent } = thresholds.promises;
    const first = plan.weeks.at(0);
    if (first === undefined)
      return lengthIs(plan, { atLeast: 1 }, appPromise("creation-draft-builder.test.ts"));
    const weeksToEvent = Math.floor(daysFrom(first.start, goal.date) / DAYS_IN_A_WEEK) + 1;
    return weeksToEvent > longestEventPlan.value
      ? lengthIs(plan, exactly(basePlanBeforeAFarEvent.value), basePlanBeforeAFarEvent.source)
      : lengthIs(plan, exactly(weeksToEvent), longestEventPlan.source);
  },
};
