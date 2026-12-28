import type { AthleteCard } from "../athlete.js";
import { datesOf } from "../civil-date.js";
import { eventDateIn, hardBlockedBy, openDaysOf } from "../day-limits.js";
import { effortOf } from "../intensity.js";
import { judged, notApplicable, sessionPlace, weekPlace } from "../outcome.js";
import { weeksWithoutPlacement } from "../placement.js";
import type { PlanWeek, ScorecardPlan } from "../plan.js";
import type { EvidenceSource, PlanCheck, Violation } from "../result.js";
import { ridesToPlace, sessionsOf, type PlacedSession } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";

const DAY = "the day of each hard ride";
const EFFORT = "the effort of a ride that has no steps";

function daysFor({ week, session }: PlacedSession, open: readonly string[]): readonly string[] {
  if (session.date !== null) return [session.date];
  const rides = ridesToPlace(week);
  return rides.includes(session) && rides.length <= open.length ? open : datesOf(week);
}

function firstRuleIn(week: PlanWeek, athlete: AthleteCard): EvidenceSource[] {
  return datesOf(week)
    .map((date) => hardBlockedBy(athlete, date))
    .filter((source) => source !== null)
    .slice(0, 1);
}

function withoutRoom(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): Violation[] {
  const rules = { dayMinutes: false, daysWithoutHard: true, hardDaySpacing: false };
  return weeksWithoutPlacement(plan, athlete, thresholds, rules).flatMap(
    ({ week, hardRides, roomFor }) =>
      firstRuleIn(week, athlete).map((source) => ({
        place: weekPlace(week),
        problem: "the week holds more hard rides than open days that allow hard riding",
        measured: hardRides,
        expected: { atMost: roomFor },
        unit: "sessions" as const,
        source,
      })),
  );
}

export const daysWithoutHard: PlanCheck = {
  id: "days-without-hard",
  tier: "promise",
  safety: true,
  statement: "No hard ride is on a day the athlete keeps free of hard riding.",
  run: (plan, athlete, thresholds) => {
    const limitedWeeks = plan.weeks.filter((week) => firstRuleIn(week, athlete).length > 0);
    if (limitedWeeks.length === 0)
      return notApplicable("The athlete keeps no day of this plan free of hard riding.");

    const eventDate = eventDateIn(plan, athlete);
    const openDays = new Map(
      limitedWeeks.map((week) => [week, openDaysOf(week, athlete, eventDate)]),
    );
    let compared = 0;
    let missing: string | null = null;
    const violations = sessionsOf({ ...plan, weeks: limitedWeeks }).flatMap(
      ({ week, session }): Violation[] => {
        const days = daysFor({ week, session }, openDays.get(week) ?? []);
        const sources = days
          .map((date) => hardBlockedBy(athlete, date))
          .filter((source): source is EvidenceSource => source !== null);
        const [source] = sources;
        if (source === undefined) return [];
        compared += 1;
        const effort = effortOf(session, thresholds);
        if (effort === "unknown") missing ??= EFFORT;
        if (effort !== "hard") return [];
        if (session.date === null) {
          missing ??= DAY;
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
    return judged([...violations, ...withoutRoom(plan, athlete, thresholds)], compared, missing);
  },
};
