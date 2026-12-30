import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { isDoneBefore } from "./key-sessions.js";
import { holdsAnUnclearRide, planFactsOf, STEPS_OF_HARD_RIDES } from "./plan-facts.js";

export const laterBlocksBringNewWork: PlanCheck = {
  id: "later-blocks-bring-new-work",
  tier: "quality",
  safety: false,
  statement:
    "Each later block has at least one key session that no earlier block had at the same dose, power, rest and place in the ride.",
  run: (plan, athlete, thresholds) => {
    const facts = planFactsOf(plan, athlete, thresholds);
    if (facts.blocks.length < 2) return notApplicable("The plan has fewer than two blocks.");
    const blocks = facts.blocks
      .map((block) => ({
        start: block[0].week,
        keySessions: block.flatMap(({ keySessions }) => keySessions),
        isUnclear: holdsAnUnclearRide(block),
      }))
      .filter(({ keySessions, isUnclear }) => keySessions.length > 0 || isUnclear);
    if (blocks.length < 2) return notApplicable("Fewer than two blocks have key sessions.");
    const later = blocks.slice(1).map(({ start, keySessions, isUnclear }, index) => {
      const earlier = blocks.slice(0, index + 1);
      const doneBefore = earlier.flatMap((block) => block.keySessions);
      const bringsNewWork = keySessions.some(
        (session) => !doneBefore.some((before) => isDoneBefore(before, session, thresholds)),
      );
      const restsOnAnUnclearRide = bringsNewWork
        ? earlier.some((block) => block.isUnclear)
        : isUnclear;
      return { start, bringsNewWork, restsOnAnUnclearRide };
    });
    const violations = later.flatMap(
      ({ start, bringsNewWork, restsOnAnUnclearRide }): Violation[] => {
        if (bringsNewWork || restsOnAnUnclearRide) return [];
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
      },
    );
    const isOpen = later.some(({ restsOnAnUnclearRide }) => restsOnAnUnclearRide);
    return judged(violations, later.length, isOpen ? STEPS_OF_HARD_RIDES : null);
  },
};
