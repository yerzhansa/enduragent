import {
  PlanChangeModelSchema,
  StoredPlanChangeIntentSchema,
  type StoredPlanChangeIntent,
  type PlanCalendarKeepingEasy,
  type PlanCalendarLifeHappened,
  type PlanCalendarWasPlanned,
  type PlanCreationDraft,
} from "@enduragent/coach-contract";
import { changeSetTargetView, storedIcuCopy } from "@enduragent/engine/calendar";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  PlanChangeEnvelopeSchema,
  dateKeyFromText,
  type PlanIcuCopyRecord,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { keepEasyWindow } from "@enduragent/sport-cycling";
import { z } from "zod";
import {
  readLifeHappenedChanges,
  readLifeHappenedToday,
  standingEpisode,
  type DraftWorkout,
  type LifeHappenedChange,
} from "./life-happened-today.js";
import { readStandingIntents, type StandingChange } from "./plan-change-applied-intent.js";
import { draftIdOf } from "./plan-change-materialize.js";
import { planChangeIntervalsNow, type PlanChangeVerdictDeps } from "./plan-change-sending.js";
import { civilOf, runningKeepEasy } from "./plan-change-today.js";

export interface LifeHappenedView {
  readonly lifeHappened: PlanCalendarLifeHappened | null;
  readonly keepingEasy: PlanCalendarKeepingEasy | null;
  readonly wasPlanned: PlanCalendarWasPlanned[];
}

type Pending = { readonly changeId: string; readonly intent: unknown };

function originalKind(kind: DraftWorkout["kind"]) {
  return kind === "event" ? null : kind;
}

function episodes(changes: readonly LifeHappenedChange[]) {
  return [...new Set(changes.map(({ intent }) => intent.date))].flatMap((date) => {
    const episode = standingEpisode(changes, date);
    return episode === null
      ? []
      : [{ date, original: episode.original, workoutId: episode.applied.intent.workoutId }];
  });
}

function rowOf(
  workouts: readonly PlanWorkoutRecord[],
  workoutId: string,
  dateKey: number,
): PlanWorkoutRecord | undefined {
  return workouts.find(
    (workout) => workout.dateKey === dateKey && draftIdOf(workout) === workoutId,
  );
}

function wasPlanned(
  draft: PlanCreationDraft,
  workouts: readonly PlanWorkoutRecord[],
  changes: readonly LifeHappenedChange[],
  standing: readonly StandingChange[],
): PlanCalendarWasPlanned[] {
  const current = new Map(
    draft.weeks.flatMap((week) => week.workouts).map((workout) => [workout.id, workout]),
  );
  const fromToday = episodes(changes).map(({ date, original, workoutId }) => {
    const dateKey = dateKeyFromText(date);
    return {
      dateKey,
      planWorkoutId: rowOf(workouts, workoutId, dateKey)?.id ?? null,
      name: original.name,
      durationS: original.minutes * 60,
    };
  });
  const fromKeepEasy = standing
    .filter(({ intent }) => intent.kind === "no-hard-training")
    .flatMap(({ diff }) => PlanChangeModelSchema.shape.diff.parse(diff))
    .flatMap(({ workoutId, before: was, after }) => {
      const now = current.get(workoutId);
      if (was === null || now?.date == null || canonicalJson(now) !== canonicalJson(after))
        return [];
      const dateKey = dateKeyFromText(now.date);
      return [
        {
          dateKey,
          planWorkoutId: rowOf(workouts, workoutId, dateKey)?.id ?? null,
          name: was.name,
          durationS: was.minutes * 60,
        },
      ];
    });
  return [...fromToday, ...fromKeepEasy].sort((left, right) => left.dateKey - right.dateKey);
}

async function readPending(store: SqlStore, planId: string): Promise<Pending | null> {
  const row = await store.get(
    "SELECT id,diff_json FROM plan_change WHERE plan_id=? AND status='preview'",
    [planId],
  );
  if (row === undefined) return null;
  const envelope = PlanChangeEnvelopeSchema.parse(JSON.parse(z.string().parse(row.diff_json)));
  return { changeId: z.string().parse(row.id), intent: envelope.intent };
}

function pendingOf(
  pending: Pending | null,
  match: (intent: StoredPlanChangeIntent) => boolean,
): string | null {
  if (pending === null) return null;
  const intent = StoredPlanChangeIntentSchema.safeParse(pending.intent);
  return intent.success && match(intent.data) ? pending.changeId : null;
}

async function appliedAtMs(store: SqlStore, changeId: string): Promise<number> {
  const row = await store.get("SELECT terminal_at_ms,updated_at_ms FROM plan_change WHERE id=?", [
    changeId,
  ]);
  return z.number().parse(row?.terminal_at_ms ?? row?.updated_at_ms ?? 0);
}

export async function readLifeHappenedView(
  deps: PlanChangeVerdictDeps,
  input: {
    readonly planId: string;
    readonly draft: PlanCreationDraft;
    readonly workouts: readonly PlanWorkoutRecord[];
    readonly copies: ReadonlyMap<string, PlanIcuCopyRecord>;
  },
): Promise<LifeHappenedView> {
  const todayDateKey = deps.todayDateKey();
  const date = civilOf(todayDateKey);
  const changes = await readLifeHappenedChanges(deps.store, input.planId);
  const standing = await readStandingIntents(deps.store, input.planId);
  const pending = await readPending(deps.store, input.planId);
  const running = runningKeepEasy(standing, todayDateKey);
  const keepingEasy =
    running === null
      ? null
      : {
          startDateKey: dateKeyFromText(running.start),
          endDateKey: dateKeyFromText(running.end),
          changeId: running.changeId,
          pendingChangeId: pendingOf(
            pending,
            (intent) =>
              intent.kind === "end-no-hard-training" && intent.changeId === running.changeId,
          ),
        };
  const today = await readLifeHappenedToday(deps.store, input.planId, input.draft, todayDateKey);
  const kind = today === null ? null : originalKind(today.original.kind);
  if (today === null || kind === null)
    return {
      lifeHappened: null,
      keepingEasy,
      wasPlanned: wasPlanned(input.draft, input.workouts, changes, standing),
    };
  const row = rowOf(input.workouts, today.original.id, todayDateKey);
  const copy = storedIcuCopy(row === undefined ? undefined : input.copies.get(row.id));
  const pendingKeepEasy = pendingOf(pending, (intent) => intent.kind === "no-hard-training");
  const applied = today.applied;
  const after = applied?.after ?? null;
  const offer = keepEasyWindow(todayDateKey);
  const orphans = [...input.copies.values()]
    .filter(
      (record) =>
        record.dateKey === todayDateKey &&
        !input.workouts.some((workout) => workout.id === record.planWorkoutId),
    )
    .map((record) => record.planWorkoutId);
  return {
    lifeHappened: {
      dateKey: todayDateKey,
      workoutId: today.original.id,
      planWorkoutId: row?.id ?? null,
      original: {
        name: today.original.name,
        durationS: today.original.minutes * 60,
        kind,
      },
      options: [...today.options],
      applied:
        applied === null
          ? null
          : {
              changeId: applied.changeId,
              option: applied.option,
              now:
                after === null
                  ? { kind: "rest" }
                  : after.date === null
                    ? { kind: "pool" }
                    : { kind: "ride", name: after.name, durationS: after.minutes * 60 },
              intervals: await planChangeIntervalsNow(deps, {
                planId: input.planId,
                changeId: applied.changeId,
                sinceMs: await appliedAtMs(deps.store, applied.changeId),
                before: new Set([...input.workouts.map((workout) => workout.id), ...orphans]),
              }),
              undo: today.undo,
              keepEasyOffer:
                applied.option === "tired-or-sick" && running === null && pendingKeepEasy === null
                  ? {
                      startDateKey: dateKeyFromText(offer.start),
                      endDateKey: dateKeyFromText(offer.end),
                    }
                  : null,
            },
      confirm:
        copy.kind === "changed-in-icu" ||
        changeSetTargetView(copy, "").mark === "replaces-your-edit",
      pendingChangeId:
        pendingOf(pending, (intent) => intent.kind === "life-happened" && intent.date === date) ??
        pendingKeepEasy,
    },
    keepingEasy,
    wasPlanned: wasPlanned(input.draft, input.workouts, changes, standing),
  };
}
