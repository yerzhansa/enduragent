import type { AthleteCard, EventType } from "../athlete.js";
import { dateAfter, DAYS_IN_A_WEEK } from "../civil-date.js";
import { notApplicable, notMeasurable } from "../outcome.js";
import type { PlanSession, PlanWeek, ScorecardPlan } from "../plan.js";
import type { CheckResult } from "../result.js";
import { hardRidePlacesIn, hardRidesThatFit } from "../room/hard-ride-places.js";
import type { Days } from "../room/week-room.js";
import { isAthletesOwn, minutesOf } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";
import { changePercent } from "./amounts.js";
import { trainingIn } from "./key-sessions.js";
import { planFactsOf, type PlanFacts, type WeekFacts } from "./plan-facts.js";
import { roomOfDays } from "./room.js";
import { percentThatFits } from "./what-fits.js";

export type TaperKind = "short" | "day" | "long";

export const TAPER_KINDS: readonly TaperKind[] = ["short", "day", "long"];

export const TAPER_KIND_OF: Readonly<Record<EventType, TaperKind>> = {
  criterium: "short",
  "time-trial": "short",
  "road-race": "day",
  "gran-fondo": "day",
  century: "day",
  "stage-race": "long",
  ultra: "long",
};

export interface SevenDays {
  readonly week: PlanWeek;
  readonly sessions: readonly PlanSession[];
  readonly percentBelowPeak: number;
  readonly mostRides: number;
  readonly percentThatFits: number;
  readonly percentBeforeTheEvent: number;
  readonly percentOfOwnRides: number;
  readonly placesForHardRides: number;
}

export interface RaceWeeks {
  readonly loadingBefore: readonly WeekFacts[];
  readonly raceWeek: SevenDays;
  readonly earlier: readonly SevenDays[];
}

type NoRaceWeeks = "no-event" | "too-short" | "days-missing";

export const DAY_OF_EACH_RIDE = "the day of each ride";

function sessionsBetween(plan: ScorecardPlan, start: string, end: string): PlanSession[] | null {
  const sessions: PlanSession[] = [];
  for (const week of plan.weeks.filter((each) => each.start <= end && start <= each.end)) {
    const isWhole = start <= week.start && week.end <= end;
    for (const session of week.sessions) {
      if (session.date === null && !isWhole) return null;
      if (session.date === null || (start <= session.date && session.date <= end))
        sessions.push(session);
    }
  }
  return sessions;
}

function readRaceWeeks(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
  { eventDate, loading }: PlanFacts,
): RaceWeeks | NoRaceWeeks {
  if (eventDate === null) return "no-event";
  const raceWeekStart = dateAfter(eventDate, 1 - DAYS_IN_A_WEEK);
  const loadingBefore = loading.filter(({ week }) => week.end < raceWeekStart);
  const [firstLoading] = loadingBefore;
  if (firstLoading === undefined) return "too-short";
  const peak = loadingBefore.reduce((most, each) =>
    each.trainingMinutes > most.trainingMinutes ? each : most,
  );
  const { freeDaysBeforeEvent } = thresholds.quality;
  const fromTheEventBack: SevenDays[] = [];
  for (let weeksBefore = 0; weeksBefore < plan.weeks.length; weeksBefore += 1) {
    const end = dateAfter(eventDate, -weeksBefore * DAYS_IN_A_WEEK);
    const start = dateAfter(end, 1 - DAYS_IN_A_WEEK);
    const week = plan.weeks.find((each) => each.start <= end && end <= each.end);
    if (week === undefined || start < plan.weeks[0].start) break;
    const sessions = sessionsBetween(plan, start, end);
    if (sessions === null) return "days-missing";
    const training = trainingIn({ ...week, sessions }, athlete);
    const fitsInto = (days: Days) => percentThatFits(roomOfDays(days, athlete, thresholds), peak);
    const daysBeforeIt = { start, end: dateAfter(end, -1) };
    const { roomPerDay } = roomOfDays(daysBeforeIt, athlete, thresholds);
    const lastDayToRide = dateAfter(eventDate, -1 - freeDaysBeforeEvent.value);
    const upToTheLastDay = { start, end: end < eventDate ? end : lastDayToRide };
    fromTheEventBack.push({
      week,
      sessions,
      percentBelowPeak: -changePercent(peak.trainingMinutes, minutesOf(training)),
      mostRides: roomPerDay.length + 1,
      percentThatFits: fitsInto({ start, end }),
      percentBeforeTheEvent: fitsInto(upToTheLastDay),
      percentOfOwnRides:
        (minutesOf(training.filter((session) => isAthletesOwn(session, athlete))) * 100) /
        peak.trainingMinutes,
      placesForHardRides: hardRidesThatFit(
        [hardRidePlacesIn(upToTheLastDay, plan, athlete, thresholds)],
        thresholds,
      ),
    });
  }
  const [raceWeek, ...earlier] = fromTheEventBack;
  return raceWeek === undefined ? "too-short" : { loadingBefore, raceWeek, earlier };
}

const raceWeeksIn = new WeakMap<PlanFacts, RaceWeeks | NoRaceWeeks>();

export function raceWeeksOf(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): RaceWeeks | NoRaceWeeks {
  const facts = planFactsOf(plan, athlete, thresholds);
  const known = raceWeeksIn.get(facts);
  if (known !== undefined) return known;
  const weeks = readRaceWeeks(plan, athlete, thresholds, facts);
  raceWeeksIn.set(facts, weeks);
  return weeks;
}

export function resultWithout(weeks: NoRaceWeeks): CheckResult {
  switch (weeks) {
    case "no-event":
      return notApplicable("The plan does not lead to an event.");
    case "too-short":
      return notApplicable("The plan has no loading week before race week.");
    case "days-missing":
      return notMeasurable(DAY_OF_EACH_RIDE);
  }
}
