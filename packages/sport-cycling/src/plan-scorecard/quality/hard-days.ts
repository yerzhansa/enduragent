import type { AthleteCard } from "../athlete.js";
import { daysFrom } from "../civil-date.js";
import { hardSessionTypeOf, type HardSessionType } from "../hard-session-type.js";
import { effortOf } from "../intensity.js";
import { judged, notApplicable, sessionPlace, weekPlace } from "../outcome.js";
import type { PlanSession } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import {
  datedSessionsOf,
  isAthletesOwn,
  sessionsOf,
  type DatedSession,
  type PlacedSession,
} from "../sessions.js";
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
    const isHardest = ({ session }: PlacedSession) =>
      HARDEST.has(hardSessionTypeOf(session, thresholds));
    const isUnclear = ({ session }: PlacedSession) =>
      session.steps === null && ["hard", "unknown"].includes(effortOf(session, thresholds));
    const possible = sessionsOf(plan).filter((each) => isHardest(each) || isUnclear(each));
    const { value, unit, source } = thresholds.quality.daysBetweenHardestSessions;
    const tooClose = (sessions: readonly DatedSession[]) =>
      sessions
        .slice(1)
        .map((later, index) => ({ earlier: sessions[index], later }))
        .filter(({ earlier, later }) => daysFrom(earlier.date, later.date) < value);
    const dated = datedSessionsOf(plan);
    const violations = tooClose(dated.filter(isHardest)).map(({ earlier, later }): Violation => ({
      place: sessionPlace(later.week, later.session),
      problem: `the session is too close to ${earlier.session.name} on ${earlier.date}`,
      measured: daysFrom(earlier.date, later.date),
      expected: { atLeast: value },
      unit,
      source,
    }));
    const mayBeTooClose = tooClose(dated.filter((each) => isHardest(each) || isUnclear(each))).some(
      ({ earlier, later }) => isUnclear(earlier) || isUnclear(later),
    );
    const hasNoDay = possible.length > 1 && possible.some(({ session }) => session.date === null);
    const missing = hasNoDay ? DAY_OF_EACH_RIDE : mayBeTooClose ? STEPS_OF_HARD_RIDES : null;
    const hardest = possible.filter(isHardest);
    if (hardest.length < 2 && missing === null)
      return notApplicable("No two sessions of the plan are known to be VO2max or anaerobic.");
    return judged(violations, hardest.length, missing);
  },
};
