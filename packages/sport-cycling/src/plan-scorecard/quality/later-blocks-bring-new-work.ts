import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { stepBetween } from "./amounts.js";
import { isSameDose, type KeySession } from "./key-sessions.js";
import {
  holdsAnUnclearRide,
  planFactsOf,
  STEPS_OF_HARD_RIDES,
  withoutKeySessions,
} from "./plan-facts.js";

const returns = (earlier: KeySession, later: KeySession, thresholds: Thresholds) =>
  isSameDose(earlier, later, thresholds) &&
  stepBetween(earlier.restMinutes, later.restMinutes, thresholds) !== "down";

export const laterBlocksBringNewWork: PlanCheck = {
  id: "later-blocks-bring-new-work",
  tier: "quality",
  safety: false,
  statement:
    "Each later block has at least one key session that no earlier block had at the same dose, power and rest.",
  run: (plan, athlete, thresholds) => {
    const facts = planFactsOf(plan, athlete, thresholds);
    if (facts.blocks.length < 2) return notApplicable("The plan has fewer than two blocks.");
    const blocks = facts.blocks
      .map((block) => ({
        start: block[0].week,
        keySessions: block.flatMap(({ keySessions }) => keySessions),
        isUnclear: holdsAnUnclearRide(block),
      }))
      .filter(({ keySessions }) => keySessions.length > 0);
    if (blocks.length < 2)
      return withoutKeySessions(facts.loading, "Fewer than two blocks have key sessions.");
    const repeating = blocks.slice(1).filter(({ keySessions }, index) => {
      const earlier = blocks.slice(0, index + 1).flatMap((block) => block.keySessions);
      const isNew = (session: KeySession) =>
        !earlier.some((before) => returns(before, session, thresholds));
      return !keySessions.some(isNew);
    });
    const violations = repeating.flatMap(({ start, isUnclear }): Violation[] => {
      if (isUnclear) return [];
      return [
        {
          place: weekPlace(start),
          problem: "the block that starts here only repeats key sessions of earlier blocks",
          measured: 0,
          expected: { atLeast: 1 },
          unit: "sessions",
          source: thresholds.quality.copiesUpTo.source,
        },
      ];
    });
    const missing = repeating.some(({ isUnclear }) => isUnclear) ? STEPS_OF_HARD_RIDES : null;
    return judged(violations, blocks.length - 1, missing);
  },
};
