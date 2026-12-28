import { appPromise, judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { minutesInWeek } from "../sessions.js";

export const easierWeeksLighter: PlanCheck = {
  id: "easier-weeks-lighter",
  tier: "promise",
  safety: true,
  statement:
    "A week the plan calls easier holds fewer minutes than the week before it, unless that week has no rides.",
  run: ({ weeks }) => {
    const pairs = weeks
      .slice(1)
      .map((week, index) => ({ week, before: weeks[index] }))
      .filter(({ week, before }) => week.claimedEasier === true && minutesInWeek(before) > 0);
    if (pairs.length === 0)
      return notApplicable("The plan calls no week easier that follows a week with rides.");
    const violations = pairs.flatMap(({ week, before }): Violation[] => {
      const measured = minutesInWeek(week);
      const below = minutesInWeek(before);
      if (measured < below) return [];
      return [
        {
          place: weekPlace(week),
          problem: "the plan calls the week easier, but it is not lighter than the week before it",
          measured,
          expected: { below },
          unit: "minutes",
          source: appPromise("creation-draft-body.test.ts"),
        },
      ];
    });
    return judged(violations, pairs.length);
  },
};
