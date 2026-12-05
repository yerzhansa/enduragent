import { missedWorkoutCardId, type MissedWorkoutCard } from "@enduragent/coach-contract";
import { addCivilDays } from "@enduragent/kernel/planning";
import { isoOf } from "../plan-calendar-read.js";
import {
  cardWorkout,
  dayWorkout,
  inDays,
  longestFirst,
  readPlanWeeks,
  workoutCount,
  type PlanWeekDeps,
  type PlanWeeksRead,
} from "./plan-weeks.js";

export function missedWorkoutCard(read: PlanWeeksRead): MissedWorkoutCard | null {
  const { plan, today } = read;
  if (plan === null) return null;
  const yesterday = addCivilDays(today, -1);
  const week = plan.weeks.find(
    (candidate) => candidate.startDateKey <= yesterday && candidate.endDateKey >= yesterday,
  );
  if (week === undefined || week.endDateKey === yesterday) return null;
  const missed = plan.workouts
    .filter((workout) => workout.dateKey === yesterday && workout.outcome.kind === "missed")
    .sort(longestFirst);
  const [first, ...rest] = missed.map(cardWorkout);
  if (first === undefined) return null;
  const next = plan.workouts
    .filter((workout) => workout.dateKey >= today && workout.outcome.kind === "planned")
    .sort((left, right) => left.dateKey - right.dateKey || longestFirst(left, right))[0];
  return {
    cardType: "missed-workout",
    localDay: isoOf(yesterday),
    workouts: [first, ...rest].slice(0, 8),
    week: workoutCount(inDays(plan.workouts, week.startDateKey, week.endDateKey)),
    next: next === undefined ? null : dayWorkout(next),
    actions: ["move-it", "drop-it", "swap-it"],
  };
}

export async function considerMissedWorkout(deps: PlanWeekDeps): Promise<void> {
  const cardId = missedWorkoutCardId(isoOf(addCivilDays(deps.todayDateKey(), -1)));
  if (await deps.cards.has(cardId)) return;
  const card = missedWorkoutCard(await readPlanWeeks(deps));
  if (card !== null && missedWorkoutCardId(card.localDay) === cardId) {
    await deps.cards.post(cardId, card);
  }
}
