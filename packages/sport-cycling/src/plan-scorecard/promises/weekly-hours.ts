import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { minutesInWeek } from "../sessions.js";

export const weeklyHours: PlanCheck = {
  id: "weekly-hours",
  tier: "promise",
  safety: true,
  statement: "No week, event included, holds more minutes than the athlete's weekly hours.",
  run: ({ weeks }, { weeklyMinutesLimit }) => {
    if (weeks.length === 0) return notApplicable("The plan has no weeks.");
    const violations = weeks.flatMap((week): Violation[] => {
      const measured = minutesInWeek(week);
      if (measured <= weeklyMinutesLimit) return [];
      return [
        {
          place: weekPlace(week),
          problem: "the week is above the athlete's weekly hours",
          measured,
          expected: { atMost: weeklyMinutesLimit },
          unit: "minutes",
          source: {
            kind: "athlete-answer",
            answer: `at most ${weeklyMinutesLimit} minutes a week`,
          },
        },
      ];
    });
    return judged(violations, weeks.length);
  },
};
