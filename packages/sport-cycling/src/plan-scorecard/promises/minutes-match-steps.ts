import { appPromise, judged, notApplicable, sessionPlace } from "../outcome.js";
import type { PlanSession } from "../plan.js";
import { sessionsOf } from "../sessions.js";
import type { PlanCheck, Violation } from "../result.js";

const needsSteps = ({ role }: PlanSession) => role === "training" || role === "fitness-test";

const wholeSeconds = (minutes: number) => Math.round(minutes * 60);

export const minutesMatchSteps: PlanCheck = {
  id: "minutes-match-steps",
  tier: "promise",
  safety: false,
  statement: "The minutes of every planned ride equal the sum of its steps.",
  run: (plan) => {
    const checked = sessionsOf(plan).filter(
      ({ session }) => session.steps !== null || needsSteps(session),
    );
    if (checked.length === 0) return notApplicable("The plan holds only rides without steps.");
    const violations = checked.flatMap(({ week, session }): Violation[] => {
      const steps = session.steps ?? [];
      const measured = steps.reduce((sum, step) => sum + step.minutes, 0);
      if (wholeSeconds(measured) === wholeSeconds(session.minutes) && measured > 0) return [];
      return [
        {
          place: sessionPlace(week, session),
          problem:
            steps.length === 0
              ? "the planned ride has no steps"
              : "the steps do not add up to the ride's minutes",
          measured,
          expected: { atLeast: session.minutes, atMost: session.minutes },
          unit: "minutes",
          source: appPromise("creation-draft-builder.test.ts"),
        },
      ];
    });
    return judged(violations, checked.length);
  },
};
