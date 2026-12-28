import { eventDateIn, openDaysOf } from "../day-limits.js";
import { appPromise, judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { undatedIn } from "../sessions.js";

export const flexibleRidesFit: PlanCheck = {
  id: "flexible-rides-fit",
  tier: "promise",
  safety: false,
  statement:
    "A week never holds more rides without a date than it has open days, one ride a day, before the event.",
  run: (plan, athlete) => {
    const flexible = plan.weeks.filter((week) => undatedIn(week).length > 0);
    if (flexible.length === 0) return notApplicable("Every ride has a date.");
    const eventDate = eventDateIn(plan, athlete);
    const violations = flexible.flatMap((week): Violation[] => {
      const measured = undatedIn(week).length;
      const openDays = openDaysOf(week, athlete, eventDate).length;
      if (measured <= openDays) return [];
      return [
        {
          place: weekPlace(week),
          problem: "the week holds more rides than it has open days",
          measured,
          expected: { atMost: openDays },
          unit: "sessions",
          source: appPromise("creation-draft-body.test.ts"),
        },
      ];
    });
    return judged(violations, flexible.length);
  },
};
