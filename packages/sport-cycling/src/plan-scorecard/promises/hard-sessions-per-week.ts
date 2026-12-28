import { effortOf } from "../intensity.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { sessionsOf } from "../sessions.js";

export const hardSessionsPerWeek: PlanCheck = {
  id: "hard-sessions-per-week",
  tier: "promise",
  safety: true,
  statement: "No week holds more hard sessions than the athlete allows.",
  run: (plan, { maxHardSessionsPerWeek: most }, thresholds) => {
    if (most === null) return notApplicable("The athlete sets no limit on hard sessions.");
    if (sessionsOf(plan).length === 0) return notApplicable("The plan has no rides.");
    const violations = plan.weeks.flatMap((week): Violation[] => {
      const measured = week.sessions.filter(
        (session) => effortOf(session, thresholds) === "hard",
      ).length;
      if (measured <= most) return [];
      return [
        {
          place: weekPlace(week),
          problem: "the week holds more hard sessions than the athlete allows",
          measured,
          expected: { atMost: most },
          unit: "sessions",
          source: {
            kind: "athlete-answer",
            answer: `at most ${most} hard ${most === 1 ? "session" : "sessions"} a week`,
          },
        },
      ];
    });
    const unknown = sessionsOf(plan).some(
      ({ session }) => effortOf(session, thresholds) === "unknown",
    );
    return judged(
      violations,
      plan.weeks.length,
      unknown ? "the effort of a ride that has no steps" : null,
    );
  },
};
