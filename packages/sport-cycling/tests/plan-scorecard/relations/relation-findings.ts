import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import {
  dateAfter,
  datesOf,
  DAYS_IN_A_WEEK,
  daysFrom,
  weekdayOf,
} from "../../../src/plan-scorecard/civil-date.js";
import {
  blockedBy,
  groupRidesOn,
  hardBlockedBy,
  minutesLimitOn,
} from "../../../src/plan-scorecard/day-limits.js";
import { effortOf } from "../../../src/plan-scorecard/intensity.js";
import type { PlanSession, PlanWeek } from "../../../src/plan-scorecard/plan.js";
import type { PlannedAthlete } from "../../../src/plan-scorecard/relations/pair-rule.js";
import type { PairViolation } from "../../../src/plan-scorecard/relations/relation-result.js";
import {
  datedSessionsOf,
  minutesInWeek,
  ridesToPlace,
} from "../../../src/plan-scorecard/sessions.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import type { PairOutcome } from "./pair-run.js";

export interface ComparedWeeks {
  readonly before: PlanWeek;
  readonly after: PlanWeek;
  readonly earlierWeek: PlanWeek | undefined;
}

export interface RelationFinding {
  readonly id: string;
  readonly about: "one-week" | "whole-plan";
  readonly ruleIds: readonly string[];
  readonly reason: string;
  readonly explains: (weeks: ComparedWeeks, outcome: PairOutcome) => boolean;
}

const SHORTEST_PLANNED_RIDE = 30;
const ROUNDING_STEP = 5;
const LONGEST_HARD_RIDE = 90;
const LONGEST_RIDE_BEFORE_THE_EVENT = 45;
const DAYS_BEFORE_THE_EVENT = 6;
const EASY_DAYS_BEFORE_THE_EVENT = 1;
const MOST_RIDES_FROM_MONDAY_TO_SUNDAY = 5;
const NO_LIMIT = Number.POSITIVE_INFINITY;

const isHard = (session: PlanSession) => effortOf(session, PROVISIONAL_THRESHOLDS) === "hard";
const isLongRide = ({ name }: PlanSession) => name === "Long ride";
const isHardForThePlanner = (session: PlanSession) =>
  isHard(session) || session.name === "Controlled effort";
const planned = ({ sessions }: PlanWeek) => sessions.filter(({ role }) => role === "training");
const tests = ({ sessions }: PlanWeek) => sessions.filter(({ role }) => role === "fitness-test");
const longest = (sessions: readonly PlanSession[]) =>
  Math.max(0, ...sessions.map(({ minutes }) => minutes));
const lostMinutes = ({ before, after }: ComparedWeeks) =>
  minutesInWeek(before) - minutesInWeek(after);

const groupRides = ({ sessions }: PlanWeek) => sessions.filter(({ role }) => role === "group-ride");

const isWithinDaysOfTheEvent = (date: string, { goal }: AthleteCard, days: number) =>
  goal.kind === "event" && daysFrom(date, goal.date) <= days;

const isNearTheEvent = (date: string, card: AthleteCard) =>
  isWithinDaysOfTheEvent(date, card, DAYS_BEFORE_THE_EVENT);

function minutesThatFitOn(date: string, card: AthleteCard): number {
  const limit = minutesLimitOn(card, date)?.minutes ?? NO_LIMIT;
  return isNearTheEvent(date, card) ? Math.min(limit, LONGEST_RIDE_BEFORE_THE_EVENT) : limit;
}

function newDays({ before, after }: ComparedWeeks, matches: (session: PlanSession) => boolean) {
  const known = before.sessions.filter(matches).map(({ date }) => date);
  return planned(after)
    .filter(matches)
    .flatMap(({ date, minutes }) =>
      date === null || known.includes(date) ? [] : [{ date, minutes }],
    );
}

function lowestLimitOfAFreeDay(week: PlanWeek, card: AthleteCard): number {
  const taken = week.sessions.map(({ date }) => date);
  const free = datesOf(week).filter(
    (date) => blockedBy(card, date) === null && !taken.includes(date),
  );
  return Math.min(...free.map((date) => minutesLimitOn(card, date)?.minutes ?? NO_LIMIT));
}

const datesOfRides = (week: PlanWeek | undefined, matches: (session: PlanSession) => boolean) =>
  (week?.sessions ?? []).filter(matches).flatMap(({ date }) => date ?? []);

const isNextTo = (date: string, others: readonly string[]) =>
  others.some((other) => Math.abs(daysFrom(other, date)) <= 1);

function placesForAHardRide({ after, earlierWeek }: ComparedWeeks, card: AthleteCard) {
  const hardBefore = datesOfRides(earlierWeek, isHardForThePlanner).slice(-1);
  const hardNow = datesOfRides(after, isHardForThePlanner);
  const long = [...datesOfRides(earlierWeek, isLongRide), ...datesOfRides(after, isLongRide)];
  const isOther = (session: PlanSession) =>
    session.role === "training" && !isHardForThePlanner(session) && !isLongRide(session);
  const isTaken = (date: string) =>
    isNextTo(date, [...hardBefore, ...hardNow]) ||
    (hardNow.length > 0 && isNextTo(date, long)) ||
    isWithinDaysOfTheEvent(date, card, EASY_DAYS_BEFORE_THE_EVENT) ||
    hardBlockedBy(card, date) !== null;
  const others = datesOfRides(after, isOther);
  return {
    areAllTaken: others.every(isTaken),
    isTheWeekBeforeInTheWay: others.some((date) => isNextTo(date, hardBefore)),
  };
}

export const RELATION_FINDINGS: readonly RelationFinding[] = [
  {
    id: "plan-starts-in-another-week",
    about: "whole-plan",
    ruleIds: ["riding-time-never-falls", "hard-sessions-never-fall"],
    reason:
      "A plan starts in the first week with an open day. An opened day can move the start a week or more earlier. Then other weeks fall under the athlete's limits, or the event is suddenly more than 24 weeks away and the plan becomes a 12-week base plan.",
    explains: ({ before, after }) => before.start !== after.start,
  },
  {
    id: "ride-becomes-a-long-ride",
    about: "one-week",
    ruleIds: ["riding-time-never-falls", "training-load-never-falls"],
    reason:
      "When half of the week's hours reach 60 minutes, one ride becomes a long ride. A long ride gets only half of the hours, and it is easy. In a week with one ride, or with one ride and very short ones, more hours then give less training.",
    explains: ({ before, after }) =>
      !before.sessions.some(isLongRide) && after.sessions.some(isLongRide),
  },
  {
    id: "fitness-test-no-longer-fits",
    about: "one-week",
    ruleIds: ["riding-time-never-falls"],
    reason:
      "The fitness test always takes 60 minutes. When a longer group ride leaves less than that, the planner moves the test to a later week and leaves the time unused.",
    explains: (weeks) =>
      tests(weeks.before).length > tests(weeks.after).length &&
      lostMinutes(weeks) <= minutesInWeek({ ...weeks.before, sessions: tests(weeks.before) }),
  },
  {
    id: "left-over-time-under-half-an-hour",
    about: "one-week",
    ruleIds: ["riding-time-never-falls"],
    reason:
      "The planner wants 30 minutes for each ride. When a group ride grows, less can be left, and the planner drops a ride instead of making another one longer. The ride that stays can even be the one on a day with a low limit.",
    explains: (weeks, { pair }) => {
      const isOnAShortDay = planned(weeks.after).some(
        ({ date }) =>
          date !== null && minutesThatFitOn(date, pair.after.card) < SHORTEST_PLANNED_RIDE,
      );
      return (
        planned(weeks.after).length < planned(weeks.before).length &&
        (lostMinutes(weeks) < SHORTEST_PLANNED_RIDE || isOnAShortDay)
      );
    },
  },
  {
    id: "flexible-week-takes-the-lowest-day-limit",
    about: "one-week",
    ruleIds: ["riding-time-never-falls"],
    reason:
      "In a flexible week the lowest minute limit of any free day caps every ride. When a day with a low limit becomes free, all rides of the week get shorter.",
    explains: ({ before, after }, { pair }) => {
      const lowest = lowestLimitOfAFreeDay(after, pair.after.card);
      return (
        lowest < lowestLimitOfAFreeDay(before, pair.before.card) &&
        lowest < longest(ridesToPlace(before))
      );
    },
  },
  {
    id: "ride-goes-to-a-day-that-holds-less",
    about: "one-week",
    ruleIds: ["riding-time-never-falls"],
    reason:
      "The planner spreads the rides over the days without looking at how long each day may be. A new day with a low limit, or a day in the last week before the event, can take the place of a day that could hold more.",
    explains: (weeks, { pair }) =>
      newDays(weeks, () => true).some(
        ({ date }) => minutesThatFitOn(date, pair.after.card) < longest(planned(weeks.before)),
      ),
  },
  {
    id: "hard-ride-takes-the-place-of-a-longer-ride",
    about: "one-week",
    ruleIds: ["riding-time-never-falls"],
    reason:
      "A hard ride lasts at most 90 minutes. When the opened day brings one more hard ride, or moves one to a day that held a longer easy ride, the week gets shorter and harder.",
    explains: (weeks) => {
      const atTheCap = (week: PlanWeek) =>
        planned(week).filter(({ minutes }) => minutes === LONGEST_HARD_RIDE).length;
      const isNewHardDay = newDays(weeks, isHard).some(
        ({ minutes }) => minutes === LONGEST_HARD_RIDE,
      );
      return isNewHardDay || atTheCap(weeks.after) > atTheCap(weeks.before);
    },
  },
  {
    id: "flexible-week-becomes-a-race-week",
    about: "one-week",
    ruleIds: ["riding-time-never-falls"],
    reason:
      "A flexible week becomes a race week, with rides of at most 45 minutes, when half of its open days are in the last week before the event. One more open day can tip that balance and halve the week.",
    explains: ({ before, after }, { pair }) =>
      isNearTheEvent(after.end, pair.after.card) &&
      longest(ridesToPlace(before)) > LONGEST_RIDE_BEFORE_THE_EVENT &&
      ridesToPlace(after).length > 0 &&
      longest(ridesToPlace(after)) <= LONGEST_RIDE_BEFORE_THE_EVENT,
  },
  {
    id: "calendar-week-is-full",
    about: "one-week",
    ruleIds: ["riding-time-never-falls", "hard-sessions-never-fall"],
    reason:
      "The planner fills its weeks in order and allows five rides from Monday to Sunday, the event included. A new ride at the end of one plan week can take the last place of the calendar week, so the next plan week loses a ride.",
    explains: ({ before, after }, { pair }) => {
      const ridden = after.sessions.map(({ date }) => date);
      const lost = planned(before).flatMap(({ date }) =>
        date === null || ridden.includes(date) ? [] : [date],
      );
      const { goal } = pair.after.card;
      const dates = new Set([
        ...(pair.after.plan === null ? [] : datedSessionsOf(pair.after.plan)).map(
          ({ date }) => date,
        ),
        ...(goal.kind === "event" ? [goal.date] : []),
      ]);
      return lost.some((date) => {
        const monday = dateAfter(date, 1 - weekdayOf(date));
        const sunday = dateAfter(monday, DAYS_IN_A_WEEK - 1);
        const rides = [...dates].filter((each) => monday <= each && each <= sunday).length;
        return rides >= MOST_RIDES_FROM_MONDAY_TO_SUNDAY;
      });
    },
  },
  {
    id: "short-group-ride-takes-the-place-of-a-ride",
    about: "one-week",
    ruleIds: ["riding-time-never-falls"],
    reason:
      "A group ride counts as one of the week's rides, however short it is. When the opened day brings a group ride of a few minutes, a planned ride goes away.",
    explains: ({ before, after }) =>
      groupRides(after).length > groupRides(before).length &&
      planned(after).length <= planned(before).length,
  },
  {
    id: "rides-rounded-down",
    about: "one-week",
    ruleIds: ["riding-time-never-falls"],
    reason:
      "The planner rounds each ride down to five minutes, so a week can lose up to four minutes per ride when the split changes.",
    explains: (weeks) =>
      planned(weeks.after).length >= planned(weeks.before).length &&
      lostMinutes(weeks) < ROUNDING_STEP * planned(weeks.after).length,
  },
  {
    id: "hard-ride-next-to-the-week-before",
    about: "one-week",
    ruleIds: ["hard-sessions-never-fall"],
    reason:
      "The planner fixes the hard days week by week and never looks ahead. The change moves the last hard ride of the week before next to this week's rides, so a hard ride here is lost. That ride counts even when it is too short to be hard.",
    explains: (weeks, { pair }) => {
      const places = placesForAHardRide(weeks, pair.after.card);
      return places.areAllTaken && places.isTheWeekBeforeInTheWay;
    },
  },
  {
    id: "hard-ride-on-a-day-too-short-for-it",
    about: "one-week",
    ruleIds: ["hard-sessions-never-fall"],
    reason:
      "The planner does not look at the minutes of a day when it picks the hard day. The new ride day allows only a few minutes, gets the hard ride, and the ride is too short to have a hard part.",
    explains: ({ after }) =>
      after.sessions.some((session) => isHardForThePlanner(session) && !isHard(session)),
  },
  {
    id: "no-ride-left-that-may-be-hard",
    about: "one-week",
    ruleIds: ["hard-sessions-never-fall"],
    reason:
      "The planner spreads the rides over the days first, and only then looks for days that may be hard. A new ride day moves the rides. Then each one stands next to the long ride or a hard ride, on the day before the event, or on a day that the athlete keeps free of hard riding.",
    explains: (weeks, { pair }) => placesForAHardRide(weeks, pair.after.card).areAllTaken,
  },
  {
    id: "group-rides-share-the-hours-in-order",
    about: "one-week",
    ruleIds: ["same-plan"],
    reason:
      "When the group rides together need more than the weekly hours, the first answer in the list gets its full time and the next one gets the rest. The order of the answers decides, and the athlete does not see that.",
    explains: ({ before }, { pair }) => {
      const { card } = pair.before;
      const asked = datesOf(before).flatMap((date) => groupRidesOn(card, weekdayOf(date)));
      const events = before.sessions.filter(({ role }) => role === "event");
      const minutes = asked.reduce((sum, ride) => sum + ride.minutes, 0);
      return (
        asked.length > 1 &&
        minutes + events.reduce((sum, event) => sum + event.minutes, 0) > card.weeklyMinutesLimit
      );
    },
  },
];

function weeksAt(number: number, { pair }: PairOutcome): ComparedWeeks | null {
  const weekOf = ({ plan }: PlannedAthlete, each: number) =>
    plan?.weeks.find((week) => week.number === each);
  const [before, after] = [weekOf(pair.before, number), weekOf(pair.after, number)];
  if (before === undefined || after === undefined) return null;
  return { before, after, earlierWeek: weekOf(pair.after, number - 1) };
}

export function findingFor(violation: PairViolation, outcome: PairOutcome): RelationFinding | null {
  const { week } = violation.place;
  const weeks = weeksAt(week ?? 1, outcome);
  if (weeks === null) return null;
  return (
    RELATION_FINDINGS.find(
      ({ about, ruleIds, explains }) =>
        (week !== null || about === "whole-plan") &&
        ruleIds.includes(outcome.rule.id) &&
        explains(weeks, outcome),
    ) ?? null
  );
}
