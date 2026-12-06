import {
  PlanCreationCardModelSchema,
  planCreationStep,
  type GoalEventCandidate,
  type PlanCreationCardModel,
} from "@enduragent/coach-contract";
import {
  dateKeyFromText,
  inclusiveCivilDays,
  type PlanCreationSeedV1,
  type PlanCreationSnapshot,
} from "@enduragent/kernel/planning";
import { defaultStart } from "@enduragent/sport-cycling";
import { withSyncedRaces, type SyncedRace } from "./goal-event-candidate-source.js";
import { buildPlanCreationDraft, type PlanCreationBuildContext } from "./plan-creation-draft.js";
import {
  goalEventDate,
  readPlanCreationInputs,
  resolveGoal,
  type PlanCreationInputs,
} from "./plan-creation-input.js";
import { availableQuickChanges } from "./plan-creation-quick-changes.js";
import { weekEvidenceOf, type UsualWeek } from "./usual-week.js";

export interface PlanCreationCardContext extends PlanCreationBuildContext {
  readonly usualWeek: UsualWeek;
  readonly calendarWindow: PlanCreationCardModel["calendarWindow"];
  readonly races: readonly SyncedRace[];
}

function planWeeksTo(date: string, today: string, firstDay: number): number {
  const start = defaultStart(today, firstDay, date);
  return date < start
    ? 0
    : Math.ceil(inclusiveCivilDays(dateKeyFromText(start), dateKeyFromText(date)) / 7);
}

function candidatesOf(
  seed: PlanCreationSeedV1 | null,
  today: string,
  firstDay: number,
): GoalEventCandidate[] {
  return (seed?.eventCandidates ?? []).map((candidate) => ({
    candidateId: candidate.candidateId,
    name: candidate.name,
    date: candidate.date,
    priority: candidate.priority ?? null,
    weeksAway: planWeeksTo(candidate.date, today, firstDay),
  }));
}

export function planCreationCard(
  snapshot: PlanCreationSnapshot,
  context: PlanCreationCardContext,
  stored: PlanCreationInputs = readPlanCreationInputs(snapshot),
): PlanCreationCardModel {
  if (snapshot.status !== "in-progress" && snapshot.status !== "review")
    throw new TypeError("Only an unfinished Plan creation has a card.");
  const seed = withSyncedRaces(snapshot.seed, context.races);
  const goal = resolveGoal(stored.goal, seed) === null ? null : stored.goal;
  const { week, limits, overrides } = stored;
  const eventDate = goalEventDate(goal, seed);
  const step = planCreationStep({ goal, week: { value: week }, limits });
  const build =
    goal === null || week === null || limits === null
      ? null
      : buildPlanCreationDraft({ goal, week, limits, overrides }, seed, context);
  const draft = build?.kind === "draft" ? build.draft : null;
  return PlanCreationCardModelSchema.parse({
    creationId: snapshot.id,
    version: snapshot.version,
    status: snapshot.status,
    step,
    goal,
    candidates: candidatesOf(seed, context.today, context.firstDay),
    week: {
      value: week,
      prefill: context.usualWeek.prefill,
      history: context.usualWeek.history,
      evidence: weekEvidenceOf(context.usualWeek.history),
      window: context.usualWeek.window,
    },
    limits,
    overrides,
    ftp: context.ftp,
    startDefault: defaultStart(context.today, context.firstDay, eventDate),
    draft,
    draftProblem:
      build?.kind === "no-workouts"
        ? { reason: "no-workouts", explanation: build.explanation }
        : null,
    quickChanges:
      draft === null || goal === null || week === null || limits === null
        ? []
        : availableQuickChanges({ goal, week, limits, overrides }, draft, eventDate),
    calendarWindow: context.calendarWindow,
  });
}
