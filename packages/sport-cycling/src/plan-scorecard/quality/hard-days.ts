import type { AthleteCard } from "../athlete.js";
import { daysFrom } from "../civil-date.js";
import { hardSessionTypeOf, type HardSessionType } from "../hard-session-type.js";
import { effortOf } from "../intensity.js";
import { judged, notApplicable, sessionPlace, weekPlace } from "../outcome.js";
import type { PlanSession } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import { datedSessionsOf, isAthletesOwn, sessionsOf } from "../sessions.js";
import type { Threshold, Thresholds } from "../thresholds/index.js";
import { STEPS_OF_HARD_RIDES } from "./plan-facts.js";
import { DAY_OF_EACH_RIDE } from "./race-weeks.js";

const HARDEST: ReadonlySet<HardSessionType | null> = new Set(["vo2max", "anaerobic"]);

const mostHardDaysFor = ({ recentRiding }: AthleteCard, { quality }: Thresholds): Threshold =>
  recentRiding === "regular" ? quality.hardDaysAWeek : quality.hardDaysAWeekWhenNew;

export const hardDaysAWeek: PlanCheck = {
  id: "hard-days-a-week",
  tier: "quality",
  safety: false,
  statement:
    "A week has at most 3 hard sessions, or 2 for an athlete who rides now and then or starts again.",
  run: (plan, athlete, thresholds) => {
    const { value, unit, source } = mostHardDaysFor(athlete, thresholds);
    const isHard = (session: PlanSession) => effortOf(session, thresholds) === "hard";
    const weeks = plan.weeks.filter(({ sessions }) =>
      sessions.some((session) => isHard(session) && !isAthletesOwn(session, athlete)),
    );
    const isUnclear = sessionsOf(plan).some(
      ({ session }) => effortOf(session, thresholds) === "unknown",
    );
    if (weeks.length === 0 && !isUnclear)
      return notApplicable("The plan has no hard session of its own.");
    const violations = weeks.flatMap((week): Violation[] => {
      const measured = week.sessions.filter(isHard).length;
      if (measured <= value) return [];
      return [
        {
          place: weekPlace(week),
          problem: "the week has too many hard sessions",
          measured,
          expected: { atMost: value },
          unit,
          source,
        },
      ];
    });
    return judged(
      violations,
      weeks.length,
      isUnclear ? "the effort of a ride without steps" : null,
    );
  },
};

export const hardestDaysApart: PlanCheck = {
  id: "hardest-days-apart",
  tier: "quality",
  safety: false,
  statement: "VO2max and anaerobic sessions are at least 2 days apart.",
  run: (plan, _athlete, thresholds) => {
    const typed = sessionsOf(plan).map(({ session }) => ({
      session,
      type: hardSessionTypeOf(session, thresholds),
    }));
    const hardest = typed.filter(({ type }) => HARDEST.has(type));
    const unknown = typed.filter(({ type }) => type === "not-stated");
    if (hardest.length + unknown.length < 2 || hardest.length === 0)
      return notApplicable("The plan has fewer than two VO2max or anaerobic sessions.");
    const { value, unit, source } = thresholds.quality.daysBetweenHardestSessions;
    const dated = datedSessionsOf(plan).filter(({ session }) =>
      HARDEST.has(hardSessionTypeOf(session, thresholds)),
    );
    const violations = dated.slice(1).flatMap((later, index): Violation[] => {
      const earlier = dated[index];
      const measured = daysFrom(earlier.date, later.date);
      if (measured >= value) return [];
      return [
        {
          place: sessionPlace(later.week, later.session),
          problem: `the session is too close to ${earlier.session.name} on ${earlier.date}`,
          measured,
          expected: { atLeast: value },
          unit,
          source,
        },
      ];
    });
    const hasUndated = hardest.some(({ session }) => session.date === null);
    const missing = hasUndated ? DAY_OF_EACH_RIDE : unknown.length > 0 ? STEPS_OF_HARD_RIDES : null;
    return judged(violations, Math.max(0, hardest.length - 1), missing);
  },
};
