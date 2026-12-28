import type { AthleteCard } from "../athlete.js";
import { eventDateIn, openDaysOf } from "../day-limits.js";
import { effortOf } from "../intensity.js";
import { appPromise, judged, notApplicable, weekPlace } from "../outcome.js";
import { weeksWithoutPlacement, type PlacementRules } from "../placement.js";
import type { ScorecardPlan } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import { ridesToPlace, undatedOwnIn } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";

const SOURCE = appPromise("creation-draft-body.test.ts");
const NO_RULE: PlacementRules = {
  dayMinutes: false,
  daysWithoutHard: false,
  hardDaySpacing: false,
};
const EVERY_RULE: PlacementRules = {
  dayMinutes: true,
  daysWithoutHard: true,
  hardDaySpacing: true,
};
const ONE_RULE: readonly PlacementRules[] = [
  { ...NO_RULE, dayMinutes: true },
  { ...NO_RULE, daysWithoutHard: true },
  { ...NO_RULE, hardDaySpacing: true },
];

function rulesThatExcludeEachOther(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): Violation[] {
  const together = weeksWithoutPlacement(plan, athlete, thresholds, EVERY_RULE);
  if (together.length === 0) return [];
  const alone = new Set(
    ONE_RULE.flatMap((rules) =>
      weeksWithoutPlacement(plan, athlete, thresholds, rules).map(({ week }) => week),
    ),
  );
  return together
    .filter(({ week }) => !alone.has(week))
    .map(({ week, hardRides, roomFor }) => ({
      place: weekPlace(week),
      problem:
        "no choice of open days keeps the minutes of each day, the days without hard riding and the space between hard rides at the same time",
      measured: hardRides,
      expected: { atMost: roomFor },
      unit: "sessions",
      source: SOURCE,
    }));
}

function missingFor(plan: ScorecardPlan, thresholds: Thresholds): string | null {
  if (plan.weeks.some((week) => undatedOwnIn(week).length > 0))
    return "the day of each group ride and event";
  const unknown = plan.weeks
    .flatMap(ridesToPlace)
    .some((session) => effortOf(session, thresholds) === "unknown");
  return unknown ? "the effort of a ride that has no steps" : null;
}

export const flexibleRidesFit: PlanCheck = {
  id: "flexible-rides-fit",
  tier: "promise",
  safety: false,
  statement:
    "The rides without a date fit on the week's open days before the event, one a day, with every limit of those days kept at once.",
  run: (plan, athlete, thresholds) => {
    const flexible = plan.weeks.filter((week) => ridesToPlace(week).length > 0);
    if (flexible.length === 0) return notApplicable("Every ride has a date.");
    const eventDate = eventDateIn(plan, athlete);
    const tooMany = flexible.flatMap((week): Violation[] => {
      const measured = ridesToPlace(week).length;
      const openDays = openDaysOf(week, athlete, eventDate).length;
      if (measured <= openDays) return [];
      return [
        {
          place: weekPlace(week),
          problem: "the week holds more rides than it has open days",
          measured,
          expected: { atMost: openDays },
          unit: "sessions",
          source: SOURCE,
        },
      ];
    });
    return judged(
      [...tooMany, ...rulesThatExcludeEachOther(plan, athlete, thresholds)],
      flexible.length,
      missingFor(plan, thresholds),
    );
  },
};
