import { DAYS_IN_A_WEEK, daysFrom } from "../civil-date.js";
import { appPromise, judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanWeek } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";

const SOURCE = appPromise("creation-draft-rules.test.ts");

function exactly(
  week: PlanWeek,
  problem: string,
  measured: number,
  expected: number,
  unit: Violation["unit"],
): Violation[] {
  if (measured === expected) return [];
  return [
    {
      place: weekPlace(week),
      problem,
      measured,
      expected: { atLeast: expected, atMost: expected },
      unit,
      source: SOURCE,
    },
  ];
}

export const weeksInOrder: PlanCheck = {
  id: "weeks-in-order",
  tier: "promise",
  safety: false,
  statement: "Weeks are numbered from 1, last seven days and follow each other without a gap.",
  run: ({ weeks }) => {
    const first = weeks.at(0);
    if (first === undefined) return notApplicable("The plan has no weeks.");
    const violations = weeks.flatMap((week, index) => [
      ...exactly(week, "the week number is out of order", week.number, index + 1, "weeks"),
      ...exactly(
        week,
        "the week does not last seven days",
        daysFrom(week.start, week.end) + 1,
        DAYS_IN_A_WEEK,
        "days",
      ),
      ...exactly(
        week,
        "the week does not start where the week before it ended",
        daysFrom(first.start, week.start),
        index * DAYS_IN_A_WEEK,
        "days",
      ),
    ]);
    return judged(violations, weeks.length);
  },
};
