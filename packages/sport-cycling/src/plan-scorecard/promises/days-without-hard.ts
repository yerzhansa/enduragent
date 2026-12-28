import { datesOf } from "../civil-date.js";
import { eventDateIn, hardBlockedBy, openDaysOf } from "../day-limits.js";
import { effortOf } from "../intensity.js";
import { judged, notApplicable, sessionPlace } from "../outcome.js";
import type { EvidenceSource, PlanCheck, Violation } from "../result.js";
import { sessionsOf } from "../sessions.js";

const EVERY = "the day of each hard ride";
const EFFORT = "the effort of a ride that has no steps";

export const daysWithoutHard: PlanCheck = {
  id: "days-without-hard",
  tier: "promise",
  safety: true,
  statement: "No hard ride is on a day the athlete keeps free of hard riding.",
  run: (plan, athlete, thresholds) => {
    const limitedWeeks = plan.weeks.filter((week) =>
      datesOf(week).some((date) => hardBlockedBy(athlete, date) !== null),
    );
    if (limitedWeeks.length === 0)
      return notApplicable("The athlete keeps no day of this plan free of hard riding.");

    const eventDate = eventDateIn(plan, athlete);
    let compared = 0;
    let missing: string | null = null;
    const violations = sessionsOf({ ...plan, weeks: limitedWeeks }).flatMap(
      ({ week, session }): Violation[] => {
        const days = session.date === null ? openDaysOf(week, athlete, eventDate) : [session.date];
        const sources = days
          .map((date) => hardBlockedBy(athlete, date))
          .filter((source): source is EvidenceSource => source !== null);
        const [source] = sources;
        if (source === undefined) return [];
        compared += 1;
        const effort = effortOf(session, thresholds);
        if (effort === "unknown") missing ??= EFFORT;
        if (effort !== "hard") return [];
        if (sources.length < days.length) {
          missing ??= EVERY;
          return [];
        }
        return [
          {
            place: sessionPlace(week, session),
            problem: "the hard ride is on a day the athlete keeps free of hard riding",
            measured: 1,
            expected: { atMost: 0 },
            unit: "sessions",
            source,
          },
        ];
      },
    );
    if (compared === 0) return notApplicable("No ride can fall on a day without hard riding.");
    return judged(violations, compared, missing);
  },
};
