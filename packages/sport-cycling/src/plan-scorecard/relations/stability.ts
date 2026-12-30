import { planDistance, SMOOTH_PARTS, TRAINING_PARTS } from "../distance/plan-distance.js";
import { WHOLE_PLAN } from "../outcome.js";
import { comparing, foundIn, type PairRule } from "./pair-rule.js";
import { judgedRelation } from "./relation-result.js";

export const smallStepSmallChange: PairRule = {
  id: "small-step-small-change",
  kind: "stability",
  blocks: false,
  because:
    "Measured: real switch points exist, and how large a jump may be is a judgement. Each jump of today's planner needs a name in the list of switch points. The structure is shown and not judged: a week kind flips at a line, so the smallest change can flip it. Rides that move to other days are not judged either.",
  statement: "The smallest step in one answer changes the training only a little.",
  run: comparing(["before", "after"], ({ before, after }, pair, thresholds) => {
    const { value, unit, source } = thresholds.relations.largestSmallStep;
    const distance = planDistance(before, after, thresholds);
    const violations = SMOOTH_PARTS.filter((part) => distance[part] > value).map((part) =>
      foundIn(pair, {
        place: WHOLE_PLAN,
        problem: `the smallest step makes a large jump in ${part}`,
        measured: distance[part],
        expected: { atMost: value },
        unit,
        source,
      }),
    );
    return judgedRelation(
      violations,
      Object.fromEntries(TRAINING_PARTS.map((part) => [part, distance[part]])),
    );
  }),
};
