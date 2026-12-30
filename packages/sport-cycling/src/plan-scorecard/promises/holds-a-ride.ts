import { appPromise, judged, WHOLE_PLAN } from "../outcome.js";
import type { PlanCheck } from "../result.js";
import { sessionsOf } from "../sessions.js";

export const holdsARide: PlanCheck = {
  id: "holds-a-ride",
  tier: "promise",
  safety: false,
  statement: "The plan holds at least one ride.",
  run: (plan) => {
    const measured = sessionsOf(plan).length;
    if (measured > 0) return judged([], measured);
    return judged(
      [
        {
          place: WHOLE_PLAN,
          problem: "the plan holds no ride",
          measured,
          expected: { atLeast: 1 },
          unit: "sessions",
          source: appPromise("creation-draft-builder.test.ts"),
        },
      ],
      1,
    );
  },
};
