import { createHash } from "node:crypto";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import {
  dateAfter,
  datesOf,
  DAYS_IN_A_WEEK,
  mondayOf,
} from "../../../src/plan-scorecard/civil-date.js";
import { isRideDay } from "../../../src/plan-scorecard/day-limits.js";
import { athleteCardOf } from "../../../src/plan-scorecard/from-creation-draft.js";
import type { PlanSession, PlanStep, PlanWeek } from "../../../src/plan-scorecard/plan.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { at } from "../plans/written-plan.js";
import type { Planner } from "../relations/pair-run.js";

const WEEKS = 12;
const SHORTEST_RIDE = 20;
const SHORTEST_HARD_RIDE = 30;
const WARM_UP = 10;
const REST = 2;
const { mostRidesPerWeek, daysBetweenHardSessions } = PROVISIONAL_THRESHOLDS.promises;
const MOST_HARD_RIDES = 3;
const HARD = "Random hard ride";
export const ONLY_WITHOUT_LIMITS =
  "Random rides are built only for athletes without limits on days or dates, without group rides and without a fitness test first.";

type Dice = (from: number, to: number) => number;

function diceFor(seed: string): Dice {
  let rolls = 0;
  return (from, to) => {
    rolls += 1;
    const hash = createHash("sha256").update(`${seed} ${rolls}`).digest();
    return from + (hash.readUInt32BE(0) % (to - from + 1));
  };
}

function someOf<Item>(items: readonly Item[], count: number, roll: Dice): Item[] {
  const left = [...items];
  return Array.from({ length: count }, () => left.splice(roll(0, left.length - 1), 1)).flat();
}

function hardSteps(minutes: number, roll: Dice): PlanStep[] {
  const work = roll(3, 15);
  const count = roll(1, Math.max(1, Math.floor((minutes - WARM_UP) / (work + REST))));
  const effort = Math.min(work, minutes - WARM_UP - REST);
  const target = at(roll(85, 125));
  const intervals = Array.from({ length: count }, () => [
    { minutes: effort, target },
    { minutes: REST, target: at(50) },
  ]).flat();
  const coolDown = minutes - WARM_UP - count * (effort + REST);
  return [
    { minutes: WARM_UP, target: at(60) },
    ...intervals,
    ...(coolDown > 0 ? [{ minutes: coolDown, target: at(50) }] : []),
  ];
}

function ride(date: string, minutes: number, isHard: boolean, roll: Dice): PlanSession {
  return {
    id: `random ${date}`,
    name: isHard ? HARD : "Random easy ride",
    role: "training",
    date,
    minutes,
    steps: isHard ? hardSteps(minutes, roll) : [{ minutes, target: at(roll(55, 72)) }],
    statedEffort: null,
    claimedPurpose: isHard ? `Random reason ${roll(1, 9)}` : null,
  };
}

function eventOn(date: string, minutes: number): PlanSession {
  return {
    id: "event",
    name: "Event",
    role: "event",
    date,
    minutes,
    steps: null,
    statedEffort: null,
    claimedPurpose: null,
  };
}

function weekFrom(
  start: string,
  number: number,
  athlete: AthleteCard,
  ridesBefore: readonly PlanSession[],
  roll: Dice,
): PlanWeek {
  const { goal, longestRideMinutes: longest, maxHardSessionsPerWeek, weeklyMinutesLimit } = athlete;
  const week = { start, end: dateAfter(start, DAYS_IN_A_WEEK - 1) };
  const eventDate = goal.kind === "event" ? goal.date : null;
  const isInTheWeek = datesOf(week).some((date) => date === eventDate);
  const event =
    isInTheWeek && eventDate !== null
      ? [eventOn(eventDate, roll(SHORTEST_RIDE, Math.min(longest, weeklyMinutesLimit)))]
      : [];
  const days = datesOf(week).filter(
    (date) => isRideDay(athlete, date) && (eventDate === null || date < eventDate),
  );
  const mostRides = Math.min(days.length, mostRidesPerWeek.value - event.length);
  const sessions: PlanSession[] = [];
  let hardLeft = maxHardSessionsPerWeek ?? MOST_HARD_RIDES;
  for (const date of someOf(days, mostRides === 0 ? 0 : roll(1, mostRides), roll).sort()) {
    const planned = [...ridesBefore, ...sessions, ...event];
    const sameMonday = planned.filter((other) => mondayOf(other.date ?? "") === mondayOf(date));
    const used = [...sessions, ...event].reduce((sum, { minutes }) => sum + minutes, 0);
    const most = Math.min(longest, weeklyMinutesLimit - used);
    if (sameMonday.length >= mostRidesPerWeek.value || most < SHORTEST_RIDE) continue;
    const minutes = roll(SHORTEST_RIDE, most);
    const isApart = planned.every(
      (other) =>
        other.name !== HARD || dateAfter(other.date ?? date, daysBetweenHardSessions.value) <= date,
    );
    const isHard = hardLeft > 0 && isApart && minutes >= SHORTEST_HARD_RIDE && roll(0, 1) === 1;
    if (isHard) hardLeft -= 1;
    sessions.push(ride(date, minutes, isHard, roll));
  }
  return {
    ...week,
    number,
    sessions: [...sessions, ...event],
    claimedPhase: null,
    claimedEasier: false,
  };
}

export const randomRides: Planner = (input) => {
  const athlete = athleteCardOf(input);
  if (athlete.rules.length > 0 || athlete.testFirst) throw new Error(ONLY_WITHOUT_LIMITS);
  const roll = diceFor(JSON.stringify(input));
  const weeks: PlanWeek[] = [];
  const count = athlete.goal.kind === "focus" ? athlete.goal.weeks : WEEKS;
  for (let number = 1; number <= count; number += 1) {
    const start = dateAfter(input.overrides.start ?? input.today, (number - 1) * DAYS_IN_A_WEEK);
    const ridesBefore = weeks.flatMap(({ sessions }) => sessions);
    weeks.push(weekFrom(start, number, athlete, ridesBefore, roll));
  }
  return { title: "Random rides", weeks };
};
