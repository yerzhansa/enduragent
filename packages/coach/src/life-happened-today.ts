import {
  LifeHappenedIntentSchema,
  PlanChangeModelSchema,
  PlanCreationDraftSchema,
  lifeHappenedOption,
  type LifeHappenedIntent,
  type LifeHappenedOption,
  type PlanCreationDraft,
} from "@enduragent/coach-contract";
import { PlanChangeEnvelopeSchema } from "@enduragent/kernel/planning";
import { createTrainingHistoryReader, type SqlStore } from "@enduragent/kernel/store";
import { shortensToday } from "@enduragent/sport-cycling";
import { z } from "zod";
import { civilOf } from "./plan-change-today.js";
import { readCompletedWorkoutIds } from "./plan-change-undo.js";

export type DraftWorkout = PlanCreationDraft["weeks"][number]["workouts"][number];

export interface LifeHappenedChange {
  readonly changeId: string;
  readonly intent: LifeHappenedIntent;
  readonly before: DraftWorkout | null;
  readonly after: DraftWorkout | null;
}

export interface LifeHappenedToday {
  readonly date: string;
  readonly draft: PlanCreationDraft;
  readonly original: DraftWorkout;
  readonly applied: (LifeHappenedChange & { readonly option: LifeHappenedOption }) | null;
  readonly options: readonly LifeHappenedOption[];
  readonly undo: boolean;
}

export async function readLifeHappenedChanges(
  store: SqlStore,
  planId: string,
): Promise<LifeHappenedChange[]> {
  const rows = await store.all(
    "SELECT id,diff_json FROM plan_change WHERE plan_id=? AND status='applied' ORDER BY result_revision_number",
    [planId],
  );
  return rows.flatMap((row) => {
    const envelope = PlanChangeEnvelopeSchema.parse(JSON.parse(z.string().parse(row.diff_json)));
    const intent = LifeHappenedIntentSchema.safeParse(envelope.intent);
    if (!intent.success) return [];
    const entry = PlanChangeModelSchema.shape.diff
      .parse(envelope.diff)
      .find(({ workoutId }) => workoutId === intent.data.workoutId);
    return [
      {
        changeId: z.string().parse(row.id),
        intent: intent.data,
        before: entry?.before ?? null,
        after: entry?.after ?? null,
      },
    ];
  });
}

function offered(original: DraftWorkout): LifeHappenedOption[] {
  return [
    ...(shortensToday(original) ? ["only-45-min" as const] : []),
    "cant-ride",
    "tired-or-sick",
  ];
}

export function standingEpisode(changes: readonly LifeHappenedChange[], date: string) {
  const list = changes.filter(({ intent }) => intent.date === date);
  const last = list.at(-1);
  const option = last === undefined ? null : lifeHappenedOption(last.intent.rule);
  if (last === undefined || option === null) return null;
  let first = list.length - 1;
  while (first > 0 && list[first - 1]?.intent.rule.kind !== "original") first -= 1;
  const original = list[first]?.before;
  return original == null ? null : { original, applied: { ...last, option } };
}

export function lifeHappenedToday(input: {
  readonly draft: PlanCreationDraft;
  readonly date: string;
  readonly changes: readonly LifeHappenedChange[];
  readonly completedWorkoutIds: ReadonlySet<string>;
  readonly rodeToday: boolean;
}): LifeHappenedToday | null {
  const episode = standingEpisode(input.changes, input.date);
  if (episode !== null) {
    const { original, applied } = episode;
    if (input.completedWorkoutIds.has(original.id)) return null;
    const taken = input.draft.weeks.some((week) =>
      week.workouts.some((workout) => workout.date === input.date && workout.id !== original.id),
    );
    const open = !input.rodeToday && !taken;
    return {
      date: input.date,
      draft: input.draft,
      original,
      applied,
      options: open ? offered(original).filter((candidate) => candidate !== applied.option) : [],
      undo: open,
    };
  }
  if (input.rodeToday) return null;
  const original = input.draft.weeks
    .flatMap((week) => week.workouts)
    .find(
      (workout) =>
        workout.date === input.date &&
        workout.kind !== "event" &&
        !input.completedWorkoutIds.has(workout.id),
    );
  if (original === undefined) return null;
  return {
    date: input.date,
    draft: input.draft,
    original,
    applied: null,
    options: offered(original),
    undo: false,
  };
}

export async function readActiveDraft(
  store: SqlStore,
  planId: string,
): Promise<{ readonly version: number; readonly draft: PlanCreationDraft } | null> {
  const row = await store.get(
    `SELECT plan.version, revision.snapshot_json FROM planning_plan plan
    JOIN plan_revision revision ON revision.plan_id=plan.plan_id AND revision.revision_number=plan.current_revision_number
    WHERE plan.plan_id=? AND plan.status='active'`,
    [planId],
  );
  if (row === undefined) return null;
  const draft = PlanCreationDraftSchema.safeParse(JSON.parse(z.string().parse(row.snapshot_json)));
  return draft.success ? { version: z.number().int().parse(row.version), draft: draft.data } : null;
}

export async function rodeOn(store: SqlStore, date: string): Promise<boolean> {
  const rides = await createTrainingHistoryReader(store).readWindow({ start: date, end: date });
  return rides.rows.length > 0;
}

export async function readLifeHappenedToday(
  store: SqlStore,
  planId: string,
  draft: PlanCreationDraft,
  todayDateKey: number,
): Promise<LifeHappenedToday | null> {
  const date = civilOf(todayDateKey);
  return lifeHappenedToday({
    draft,
    date,
    changes: await readLifeHappenedChanges(store, planId),
    completedWorkoutIds: await readCompletedWorkoutIds(store, planId),
    rodeToday: await rodeOn(store, date),
  });
}
