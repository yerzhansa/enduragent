import type { AthleteCard } from "../athlete.js";
import { weekdayOf } from "../civil-date.js";
import { eventDateIn } from "../day-limits.js";
import { effortOf, loadOf } from "../intensity.js";
import type { PlanSession, ScorecardPlan } from "../plan.js";
import { planStructureOf, type WeekStructure } from "../plan-structure.js";
import {
  hardRidePlacesIn,
  hardRidesThatFit,
  type HardRidePlaces,
} from "../room/hard-ride-places.js";
import { roomInAWeek } from "../room/week-room.js";
import { isAthletesOwn, minutesOf } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";
import { reaches, sum } from "./amounts.js";
import { keySessionsIn, plannedSessionsIn, trainingIn, type KeySession } from "./key-sessions.js";
import { rideLoadOf, type RideLoad } from "./load-range.js";
import { roomOfDays } from "./room.js";
import type { Ride, RidesInTheirRoom } from "./what-fits.js";

export interface WeekFacts extends WeekStructure, RidesInTheirRoom {
  readonly load: number;
  readonly rideLoads: readonly RideLoad[];
  readonly keySessions: readonly KeySession[];
  readonly minutesOfUnclearRides: number;
  readonly isAtHoursLimit: boolean;
  readonly hasOnlyOwnRides: boolean;
  readonly hardRidePlaces: HardRidePlaces;
}

export interface PlanFacts {
  readonly weeks: readonly WeekFacts[];
  readonly loading: readonly WeekFacts[];
  readonly blocks: readonly (readonly WeekFacts[])[];
  readonly phases: readonly (readonly WeekFacts[])[];
  readonly eventDate: string | null;
}

export const isUnclear = (session: PlanSession, thresholds: Thresholds): boolean =>
  session.steps === null && effortOf(session, thresholds) !== "not-hard";

function readFacts(plan: ScorecardPlan, athlete: AthleteCard, thresholds: Thresholds): PlanFacts {
  const structure = planStructureOf(plan, athlete, thresholds);
  const eventDate = eventDateIn(plan, athlete);
  const weeks = structure.weeks.map((each): WeekFacts => {
    const { week, trainingMinutes } = each;
    const training = trainingIn(week, athlete);
    const room = roomOfDays(week, athlete, thresholds);
    const rides = training.map((session): Ride => ({
      weekday: session.date === null ? null : weekdayOf(session.date),
      minutes: session.minutes,
      load: rideLoadOf(session, athlete, thresholds),
    }));
    const fullFrom = thresholds.quality.atHoursLimitFrom.value;
    return {
      ...each,
      ...room,
      rides,
      load: sum(training.map((session) => loadOf(session, thresholds).load)),
      rideLoads: rides.map(({ load }) => load),
      keySessions: keySessionsIn(week, athlete, thresholds),
      minutesOfUnclearRides: minutesOf(
        plannedSessionsIn(week, athlete).filter((session) => isUnclear(session, thresholds)),
      ),
      isAtHoursLimit: reaches(
        trainingMinutes * 100,
        roomInAWeek(room.roomPerDay, athlete) * fullFrom,
      ),
      hasOnlyOwnRides:
        training.length > 0 && training.every((session) => isAthletesOwn(session, athlete)),
      hardRidePlaces: hardRidePlacesIn(week, plan, athlete, thresholds),
    };
  });
  const loading = weeks.filter(({ kind }) => kind === "loading");
  return {
    weeks,
    loading,
    blocks: structure.blocks.map((_, index) => loading.filter(({ block }) => block === index + 1)),
    phases: structure.phases.map((_, index) => loading.filter(({ phase }) => phase === index + 1)),
    eventDate,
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
export const STEPS_OF_EACH_RIDE = "the steps of each ride";

export const holdsAnUnclearRide = (weeks: readonly WeekFacts[]): boolean =>
  weeks.some(({ minutesOfUnclearRides }) => minutesOfUnclearRides > 0);

export const leavesPlacesForHardRides = (
  weeks: readonly WeekFacts[],
  thresholds: Thresholds,
  fewest = 1,
): boolean =>
  hardRidesThatFit(
    weeks.map((week) => week.hardRidePlaces),
    thresholds,
  ) >= fewest;

export const NO_PLACE_FOR_HARD_RIDES =
  "The athlete's answers and own hard rides leave no place for a planned hard ride.";
