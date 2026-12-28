import type { AthleteCard } from "../athlete.js";
import { datesOf, weekdayName, weekdayOf } from "../civil-date.js";
import {
  blockedBy,
  eventDateIn,
  groupRidesOn,
  hardBlockedBy,
  minutesLimitOn,
  type GroupRide,
} from "../day-limits.js";
import { judged, notApplicable, sessionPlace, weekPlace } from "../outcome.js";
import type { PlanSession, PlanWeek } from "../plan.js";
import type { EvidenceSource, PlanCheck, Violation } from "../result.js";
import { isAthletesOwn } from "../sessions.js";

interface AskedRide {
  readonly week: PlanWeek;
  readonly date: string;
  readonly asked: readonly GroupRide[];
  readonly weekIsFull: boolean;
}

function answerOf(rides: readonly GroupRide[]): EvidenceSource {
  const texts = rides.map(
    ({ weekday, minutes, effort }) =>
      `${effort} group ride of ${minutes} minutes on ${weekdayName(weekday)}`,
  );
  return { kind: "athlete-answer", answer: texts.join(" or ") };
}

function askedRidesIn(week: PlanWeek, athlete: AthleteCard, eventDate: string | null): AskedRide[] {
  const ownMinutes = week.sessions
    .filter(isAthletesOwn)
    .reduce((sum, session) => sum + session.minutes, 0);
  return datesOf(week).flatMap((date) => {
    const asked = groupRidesOn(athlete, weekdayOf(date));
    const possible =
      asked.length > 0 &&
      (eventDate === null || date < eventDate) &&
      blockedBy(athlete, date) === null &&
      minutesLimitOn(athlete, date)?.minutes !== 0;
    return possible
      ? [{ week, date, asked, weekIsFull: ownMinutes >= athlete.weeklyMinutesLimit }]
      : [];
  });
}

function minutesProblem(
  { week, date, asked, weekIsFull }: AskedRide,
  ride: PlanSession,
  athlete: AthleteCard,
): Violation[] {
  const longest = Math.max(...asked.map(({ minutes }) => minutes));
  const shortest = Math.min(
    ...asked.map(({ minutes }) => minutes),
    athlete.longestRideMinutes,
    minutesLimitOn(athlete, date)?.minutes ?? Number.POSITIVE_INFINITY,
  );
  if (ride.minutes <= longest && (weekIsFull || ride.minutes >= shortest)) return [];
  return [
    {
      place: sessionPlace(week, ride),
      problem: "the group ride does not have the minutes the athlete confirmed",
      measured: ride.minutes,
      expected: { atLeast: Math.min(shortest, longest), atMost: longest },
      unit: "minutes",
      source: answerOf(asked),
    },
  ];
}

function effortProblem(
  { week, date, asked }: AskedRide,
  ride: PlanSession,
  athlete: AthleteCard,
): Violation[] {
  const hardIsAllowed = hardBlockedBy(athlete, date) === null;
  const kept = asked.some(({ effort }) => (hardIsAllowed ? effort : "easy") === ride.statedEffort);
  if (ride.statedEffort === null || kept) return [];
  return [
    {
      place: sessionPlace(week, ride),
      problem: "the group ride does not have the effort the athlete confirmed",
      measured: 0,
      expected: { atLeast: 1 },
      unit: "sessions",
      source: answerOf(asked),
    },
  ];
}

function problemsWith(asked: AskedRide, athlete: AthleteCard): Violation[] {
  const rides = asked.week.sessions.filter(
    ({ role, date }) => role === "group-ride" && date === asked.date,
  );
  const [ride] = rides;
  if (rides.length === 1 && ride !== undefined)
    return [...minutesProblem(asked, ride, athlete), ...effortProblem(asked, ride, athlete)];
  if (rides.length === 0 && asked.weekIsFull) return [];
  return [
    {
      place: weekPlace(asked.week),
      problem: `the athlete's group ride is not on ${asked.date} exactly once`,
      measured: rides.length,
      expected: { atLeast: 1, atMost: 1 },
      unit: "sessions",
      source: answerOf(asked.asked),
    },
  ];
}

export const groupRidesKept: PlanCheck = {
  id: "group-rides-kept",
  tier: "promise",
  safety: false,
  statement:
    "Each group ride is on its weekday every week, as long and as hard as the athlete confirmed, unless the athlete's own limits leave no room.",
  run: (plan, athlete) => {
    const eventDate = eventDateIn(plan, athlete);
    const asked = plan.weeks.flatMap((week) => askedRidesIn(week, athlete, eventDate));
    if (asked.length === 0) return notApplicable("The athlete has no group ride in this plan.");
    return judged(
      asked.flatMap((ride) => problemsWith(ride, athlete)),
      asked.length,
    );
  },
};
