import { daysFrom } from "../civil-date.js";
import { effortOf } from "../intensity.js";
import { judged, notApplicable, sessionPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { datedSessionsOf, sessionsOf } from "../sessions.js";

export const hardDaySpacing: PlanCheck = {
  id: "hard-day-spacing",
  tier: "promise",
  safety: true,
  statement: "Hard sessions are never on the same day or on back-to-back days.",
  run: (plan, _athlete, thresholds) => {
    const { value, unit, source } = thresholds.promises.daysBetweenHardSessions;
    const efforts = sessionsOf(plan).map(({ session }) => effortOf(session, thresholds));
    const unknown = efforts.includes("unknown");
    const hardCount = efforts.filter((effort) => effort === "hard").length;
    if (hardCount < 2 && !unknown)
      return notApplicable("The plan has fewer than two hard sessions.");

    const hard = datedSessionsOf(plan).filter(
      ({ session }) => effortOf(session, thresholds) === "hard",
    );
    const violations = hard.slice(1).flatMap((later, index): Violation[] => {
      const earlier = hard[index];
      const measured = daysFrom(earlier.date, later.date);
      if (measured >= value) return [];
      return [
        {
          place: sessionPlace(later.week, later.session),
          problem: `the hard session is too close to ${earlier.session.name} on ${earlier.date}`,
          measured,
          expected: { atLeast: value },
          unit,
          source,
        },
      ];
    });
    const missing = unknown
      ? "the effort of a ride that has no steps"
      : hard.length < hardCount
        ? "the day of each hard ride"
        : null;
    return judged(violations, Math.max(0, hard.length - 1), missing);
  },
};
