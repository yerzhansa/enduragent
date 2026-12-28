import type { AthleteCard } from "../athlete.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanWeek } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import { countAthletesOwn, groupRideDatesIn, sessionsOf, undatedOwnIn } from "../sessions.js";

function mostOwnRidesIn(week: PlanWeek, athlete: AthleteCard): number {
  const { goal } = athlete;
  const eventIsHere = goal.kind === "event" && week.start <= goal.date && goal.date <= week.end;
  return groupRideDatesIn(week, athlete).length + (eventIsHere ? 1 : 0);
}

export const ridesPerWeek: PlanCheck = {
  id: "rides-per-week",
  tier: "promise",
  safety: false,
  statement:
    "A week holds at most five rides; only the athlete's own group rides and event can make it more.",
  run: (plan, athlete, thresholds) => {
    if (sessionsOf(plan).length === 0) return notApplicable("The plan has no rides.");
    const { value, unit, source } = thresholds.promises.mostRidesPerWeek;
    let needsADay = false;
    const violations = plan.weeks.flatMap((week): Violation[] => {
      const own = countAthletesOwn(week.sessions, athlete);
      const perhapsOwn = Math.min(own + undatedOwnIn(week).length, mostOwnRidesIn(week, athlete));
      const atMost = Math.max(value, own, perhapsOwn);
      const measured = week.sessions.length;
      if (measured > Math.max(value, own)) needsADay = true;
      if (measured <= atMost) return [];
      return [
        {
          place: weekPlace(week),
          problem: "the week holds too many rides",
          measured,
          expected: { atMost },
          unit,
          source,
        },
      ];
    });
    return judged(
      violations,
      plan.weeks.length,
      needsADay ? "the day of each group ride and event" : null,
    );
  },
};
