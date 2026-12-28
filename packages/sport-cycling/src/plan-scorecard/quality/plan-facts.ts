import type { AthleteCard } from "../athlete.js";
import { datesOf } from "../civil-date.js";
import { eventDateIn, isDatedLimitOn } from "../day-limits.js";
import { effortOf, loadOf } from "../intensity.js";
import { notApplicable, notMeasurable } from "../outcome.js";
import type { ScorecardPlan } from "../plan.js";
import { planStructureOf, type WeekStructure } from "../plan-structure.js";
import type { CheckResult } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { reaches, sum } from "./amounts.js";
import { keySessionsIn, plannedSessionsIn, trainingIn, type KeySession } from "./key-sessions.js";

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

function readFacts(plan: ScorecardPlan, athlete: AthleteCard, thresholds: Thresholds): PlanFacts {
  const structure = planStructureOf(plan, athlete, thresholds);
  const weeks = structure.weeks.map((each): WeekFacts => {
    const { week, trainingMinutes } = each;
    const hoursLimit = athlete.weeklyMinutesLimit * thresholds.quality.atHoursLimitFrom.value;
    return {
      ...each,
      load: sum(trainingIn(week, athlete).map((session) => loadOf(session, thresholds).load)),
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

interface RememberedFacts {
  readonly athlete: AthleteCard;
  readonly thresholds: Thresholds;
  readonly facts: PlanFacts;
}

const lastFactsOf = new WeakMap<ScorecardPlan, RememberedFacts>();

export function planFactsOf(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): PlanFacts {
  const last = lastFactsOf.get(plan);
  if (last?.athlete === athlete && last.thresholds === thresholds) return last.facts;
  const facts = readFacts(plan, athlete, thresholds);
  lastFactsOf.set(plan, { athlete, thresholds, facts });
  return facts;
}

export const STEPS_OF_HARD_RIDES = "the steps of a hard ride";

export const holdsAnUnclearRide = (weeks: readonly WeekFacts[]): boolean =>
  weeks.some(({ hasHardRideWithoutSteps }) => hasHardRideWithoutSteps);

export function withoutKeySessions(weeks: readonly WeekFacts[], reason: string): CheckResult {
  return holdsAnUnclearRide(weeks) ? notMeasurable(STEPS_OF_HARD_RIDES) : notApplicable(reason);
}
