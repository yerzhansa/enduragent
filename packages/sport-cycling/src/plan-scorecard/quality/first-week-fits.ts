import type { AthleteCard } from "../athlete.js";
import { judged, notApplicable, notMeasurable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { exceeds, reaches, shownPercent } from "./amounts.js";
import { planFactsOf, type WeekFacts } from "./plan-facts.js";

function comparedWith(
  first: WeekFacts,
  amount: "minutes" | "load",
  recent: number,
  { quality }: Thresholds,
): Violation[] {
  const { firstWeekFrom, firstWeekUpTo } = quality;
  const planned = amount === "minutes" ? first.trainingMinutes : first.load;
  const share = (planned * 100) / recent;
  if (reaches(share, firstWeekFrom.value) && !exceeds(share, firstWeekUpTo.value)) return [];
  return [
    {
      place: weekPlace(first.week),
      problem: `the first week's ${amount} do${amount === "load" ? "es" : ""} not fit the athlete's recent weeks`,
      measured: shownPercent(share),
      expected: { atLeast: firstWeekFrom.value, atMost: firstWeekUpTo.value },
      unit: firstWeekFrom.unit,
      source: firstWeekFrom.source,
    },
  ];
}

export function isBackFromTimeOff({ weeksOff, recentWeeklyMinutes }: AthleteCard): boolean {
  return (weeksOff ?? 0) > 0 || recentWeeklyMinutes === 0;
}

export const firstWeekFits: PlanCheck = {
  id: "first-week-fits",
  tier: "quality",
  safety: true,
  statement:
    "The first week has 85 to 110 percent of the minutes, and of the load when it is known, that the athlete rode in recent weeks.",
  run: (plan, athlete, thresholds) => {
    const { recentWeeklyMinutes, recentWeeklyLoad } = athlete;
    const first = planFactsOf(plan, athlete, thresholds).weeks.find(({ kind }) => kind !== "empty");
    if (first === undefined) return notApplicable("The plan has no rides.");
    if (isBackFromTimeOff(athlete))
      return notMeasurable("the athlete's weekly minutes before the time off");
    if (recentWeeklyMinutes === undefined)
      return notMeasurable("the athlete's weekly minutes in the last 4 to 6 weeks");
    const minutes = comparedWith(first, "minutes", recentWeeklyMinutes, thresholds);
    const load =
      recentWeeklyLoad === undefined || recentWeeklyLoad === 0
        ? []
        : comparedWith(first, "load", recentWeeklyLoad, thresholds);
    return judged([...minutes, ...load], 1);
  },
};
