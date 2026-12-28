import type { AthleteCard } from "../athlete.js";
import { datesOf } from "../civil-date.js";
import { eventDateIn, isDatedLimitOn } from "../day-limits.js";
import { effortOf, loadOf } from "../intensity.js";
import type { ScorecardPlan } from "../plan.js";
import { planStructureOf, type WeekStructure } from "../plan-structure.js";
import type { Thresholds } from "../thresholds/index.js";
import { reaches, sum } from "./amounts.js";
import { keySessionsIn, plannedSessionsIn, type KeySession } from "./key-sessions.js";

export interface WeekFacts extends WeekStructure {
  readonly load: number;
  readonly keySessions: readonly KeySession[];
  readonly hasHardRideWithoutSteps: boolean;
  readonly isAtHoursLimit: boolean;
  readonly isCutByDatedLimit: boolean;
}

export interface PlanFacts {
  readonly weeks: readonly WeekFacts[];
  readonly loading: readonly WeekFacts[];
  readonly blocks: readonly (readonly WeekFacts[])[];
  readonly eventDate: string | null;
}

export function planFactsOf(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): PlanFacts {
  const structure = planStructureOf(plan, athlete, thresholds);
  const weeks = structure.weeks.map((each): WeekFacts => {
    const { week, trainingMinutes } = each;
    const hoursLimit = athlete.weeklyMinutesLimit * thresholds.quality.atHoursLimitFrom.value;
    return {
      ...each,
      load: sum(
        week.sessions
          .filter((session) => effortOf(session, thresholds) !== "event")
          .map((session) => loadOf(session, thresholds).load),
      ),
      keySessions: keySessionsIn(week, athlete, thresholds),
      hasHardRideWithoutSteps: plannedSessionsIn(week, athlete).some(
        (session) => session.steps === null && effortOf(session, thresholds) !== "not-hard",
      ),
      isAtHoursLimit: reaches(trainingMinutes * 100, hoursLimit),
      isCutByDatedLimit: datesOf(week).some((date) => isDatedLimitOn(athlete, date)),
    };
  });
  const loading = weeks.filter(({ kind }) => kind === "loading");
  return {
    weeks,
    loading,
    blocks: structure.blocks.map((_, index) => loading.filter(({ block }) => block === index + 1)),
    eventDate: eventDateIn(plan, athlete),
  };
}

export const STEPS_OF_HARD_RIDES = "the steps of a hard ride";
