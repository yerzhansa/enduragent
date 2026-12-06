import {
  weekReviewCardId,
  type PlanCalendarWeek,
  type WeekReviewCard,
  type WeekReviewFacts,
} from "@enduragent/coach-contract";
import type {
  WeekReviewWriterFacts,
  WeekReviewWriterPort,
} from "@enduragent/engine/coach-text-writer";
import { addCivilDays } from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { isoOf } from "../plan-calendar-read.js";
import { formOf } from "./morning-facts.js";
import { writeCardNote } from "./note-writer.js";
import {
  dayWorkout,
  inDays,
  longestFirst,
  readPlanWeeks,
  workoutCount,
  type PlanWeekDeps,
  type PlanWeeksRead,
  type RunningPlan,
} from "./plan-weeks.js";

export const WEEK_REVIEW_LATEST_DAYS = 3;
const NEXT_WEEK_WORKOUTS = 3;
const FORM_LIMIT = 500;

export interface WeekReviewDeps extends PlanWeekDeps {
  readonly coachText: WeekReviewWriterPort & { available(): boolean };
  readonly writerDeadlineMs?: number;
}

export function reviewedWeek(read: PlanWeeksRead): PlanCalendarWeek | null {
  const ended = read.plan?.weeks.filter((week) => week.endDateKey < read.today).at(-1);
  if (ended === undefined) return null;
  if (read.today > addCivilDays(ended.endDateKey, WEEK_REVIEW_LATEST_DAYS)) return null;
  return read.syncCovers(ended.endDateKey) ? ended : null;
}

async function readForm(store: SqlStore, week: PlanCalendarWeek): Promise<WeekReviewFacts["form"]> {
  const rows = await store.all(
    "SELECT date_key, fields_json FROM wellness WHERE date_key IN (?, ?)",
    [week.startDateKey, week.endDateKey],
  );
  const formOn = (dateKey: number): number | null => {
    const form = formOf(rows.find((row) => row.date_key === dateKey)?.fields_json);
    if (form === null) return null;
    const whole = Math.round(form);
    return Math.abs(whole) <= FORM_LIMIT ? whole : null;
  };
  const first = formOn(week.startDateKey);
  const last = formOn(week.endDateKey);
  return first === null || last === null ? null : { first, last };
}

function weekLoad(read: PlanWeeksRead, week: PlanCalendarWeek): number | null {
  const loads = read.activities.flatMap((activity) =>
    activity.dateKey >= week.startDateKey &&
    activity.dateKey <= week.endDateKey &&
    activity.load !== null
      ? [activity.load]
      : [],
  );
  return loads.length === 0 ? null : loads.reduce((total, load) => total + load, 0);
}

function nextWeekWorkouts(plan: RunningPlan, week: PlanCalendarWeek) {
  const next = plan.weeks.find((candidate) => candidate.index === week.index + 1);
  if (next === undefined) return [];
  return inDays(plan.workouts, next.startDateKey, next.endDateKey)
    .filter((workout) => workout.outcome.kind !== "removed-by-you")
    .sort(longestFirst)
    .slice(0, NEXT_WEEK_WORKOUTS)
    .sort((left, right) => left.dateKey - right.dateKey);
}

export async function weekReviewFacts(
  deps: Pick<PlanWeekDeps, "store">,
  read: PlanWeeksRead & { readonly plan: RunningPlan },
  week: PlanCalendarWeek,
): Promise<{
  readonly card: Omit<WeekReviewCard, "body">;
  readonly writer: WeekReviewWriterFacts;
}> {
  const { plan } = read;
  const workouts = inDays(plan.workouts, week.startDateKey, week.endDateKey)
    .filter((workout) => workout.outcome.kind !== "removed-by-you")
    .sort((left, right) => left.dateKey - right.dateKey || longestFirst(left, right));
  const facts: WeekReviewFacts = {
    workouts: workoutCount(workouts),
    time:
      week.plannedS === 0 && week.doneS === 0
        ? null
        : { doneS: week.doneS, plannedS: week.plannedS },
    load: weekLoad(read, week),
    form: await readForm(deps.store, week),
  };
  const next = nextWeekWorkouts(plan, week);
  const card: Omit<WeekReviewCard, "body"> = {
    cardType: "week-review",
    planId: plan.planId,
    week: week.index,
    startDay: isoOf(week.startDateKey),
    endDay: isoOf(week.endDateKey),
    facts,
    nextWeek: { startDay: isoOf(addCivilDays(week.endDateKey, 1)), workouts: next.map(dayWorkout) },
    actions: ["open-calendar", "ask-about-next-week"],
  };
  const named = (workout: (typeof workouts)[number]) => ({
    date: isoOf(workout.dateKey),
    name: workout.name,
    durationS: workout.durationS,
  });
  return {
    card,
    writer: {
      week: week.index,
      startDate: card.startDay,
      endDate: card.endDay,
      facts: {
        workoutsDone: facts.workouts?.done ?? null,
        workoutsCounted: facts.workouts?.counted ?? null,
        riddenS: facts.time?.doneS ?? null,
        plannedS: facts.time?.plannedS ?? null,
        load: facts.load,
        formFirstDay: facts.form?.first ?? null,
        formLastDay: facts.form?.last ?? null,
      },
      workouts: workouts.map((workout) => ({ ...named(workout), outcome: workout.outcome.kind })),
      nextWeek: next.map(named),
    },
  };
}

export async function considerWeekReview(deps: WeekReviewDeps): Promise<void> {
  const read = await readPlanWeeks(deps);
  const week = reviewedWeek(read);
  if (week === null || read.plan === null) return;
  const cardId = weekReviewCardId(read.plan.planId, week.index);
  if (await deps.cards.has(cardId)) return;
  const { card, writer } = await weekReviewFacts(deps, { ...read, plan: read.plan }, week);
  const body = await writeCardNote(
    {
      available: () => deps.coachText.available(),
      ...(deps.writerDeadlineMs === undefined ? {} : { deadlineMs: deps.writerDeadlineMs }),
      ...(deps.logger === undefined ? {} : { logger: deps.logger }),
    },
    "week_review_note_not_written",
    (signal) => deps.coachText.writeWeekReview(writer, signal),
  );
  await deps.cards.post(cardId, { ...card, body });
}
