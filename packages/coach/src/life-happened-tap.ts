import {
  PlanCreationDraftSchema,
  lifeHappenedRule,
  type LifeHappenedIntent,
  type LifeHappenedRule,
  type PlanCalendarLifeHappenedParams,
  type PlanCalendarRpcResult,
} from "@enduragent/coach-contract";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  PlanChangeEnvelopeSchema,
  createPlanChangeRepository,
  type PlanCreationCommandStamp,
} from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { applyTodayChange, type TodayChange } from "@enduragent/sport-cycling";
import { readActiveDraft, readLifeHappenedToday } from "./life-happened-today.js";
import type { PlanCalendarChangeDeps } from "./plan-calendar-changes.js";
import { sha256 } from "./plan-calendar-edit.js";
import { keptRows, pendingCoachChange } from "./plan-change-kept-edits.js";
import { materializePlanChange } from "./plan-change-materialize.js";
import {
  planChangeIntervals,
  planWorkoutIds,
  type PlanChangeSendingDeps,
} from "./plan-change-sending.js";
import { lifeHappenedTitles } from "./plan-change-titles.js";
import { todayPremise } from "./plan-change-today.js";

type TapDeps = PlanCalendarChangeDeps & PlanChangeSendingDeps;

const UNAVAILABLE: PlanCalendarRpcResult = {
  status: "refused",
  reason: "life-happened-unavailable",
};
const UPDATED: PlanCalendarRpcResult = { status: "change-updated" };

type Inside =
  | { readonly kind: "done"; readonly result: PlanCalendarRpcResult }
  | { readonly kind: "applied"; readonly changeId: string; readonly version: number };

function todayChange(rule: LifeHappenedRule): TodayChange {
  switch (rule.kind) {
    case "date-duration":
      return { kind: "date-duration", minutes: rule.minutes };
    case "time-off":
      return { kind: "time-off" };
    case "original":
      return { kind: "original" };
  }
}

function inTransaction(store: SqlStore): SqlStore & {
  transaction<T>(run: () => Promise<T>): Promise<T>;
} {
  return {
    exec: (sql: string) => store.exec(sql),
    get: store.get.bind(store),
    all: store.all.bind(store),
    run: store.run.bind(store),
    close: () => store.close(),
    transaction: async <T>(run: () => Promise<T>): Promise<T> => run(),
  };
}

async function tapInside(
  deps: TapDeps,
  request: PlanCalendarLifeHappenedParams,
  todayDateKey: number,
): Promise<Inside> {
  const store = inTransaction(deps.store);
  const active = await readActiveDraft(store, request.planId);
  if (active === null)
    return { kind: "done", result: { status: "refused", reason: "no-active-plan" } };
  if (active.version !== request.expectedVersion) return { kind: "done", result: UPDATED };
  const today = await readLifeHappenedToday(store, request.planId, active.draft, todayDateKey);
  const allowed =
    today !== null &&
    today.original.id === request.workoutId &&
    (request.option === "undo" ? today.undo : today.options.includes(request.option));
  if (!allowed) return { kind: "done", result: UNAVAILABLE };
  const intent: LifeHappenedIntent = {
    kind: "life-happened",
    date: today.date,
    workoutId: today.original.id,
    rule: lifeHappenedRule(request.option),
  };
  const repository = createPlanChangeRepository(store, {
    newId: () => deps.identity.newUlid(),
    sha256,
  });
  const stamp = async (name: string): Promise<PlanCreationCommandStamp> => {
    const commandId = deps.identity.newUlid();
    const clock = deps.identity.hlcStamp();
    return {
      commandId,
      requestDigest: await sha256(canonicalJson({ commandId, name, tap: request })),
      nowMs: clock.physicalMs,
      deviceId: await deps.identity.deviceId(),
      hlcPhysicalMs: clock.physicalMs,
      hlcCounter: clock.counter,
    };
  };
  let diff: ReturnType<typeof applyTodayChange>["diff"] = [];
  const previewCommand = await stamp("preview");
  const preview = await repository.preview({
    command: previewCommand,
    planId: request.planId,
    expectedVersion: active.version,
    nowMs: previewCommand.nowMs,
    changeId: deps.identity.newUlid(),
    build({ snapshotJson }) {
      const changed = applyTodayChange({
        draft: PlanCreationDraftSchema.parse(JSON.parse(snapshotJson)),
        original: today.original,
        change: todayChange(intent.rule),
        todayDateKey,
      });
      if (changed.diff.length === 0) return { status: "rejected", reason: "invalid-intent" };
      diff = changed.diff;
      return {
        afterSnapshotJson: canonicalJson(changed.after),
        envelope: PlanChangeEnvelopeSchema.parse({
          title: lifeHappenedTitles[request.option],
          intent,
          diff: changed.diff,
          totals: changed.totals,
          supersedes: null,
          premises: [todayPremise(todayDateKey)],
          confidence: "Your choice for today.",
        }),
      };
    },
  });
  if (preview.status !== "previewed")
    return { kind: "done", result: preview.reason === "stale-version" ? UPDATED : UNAVAILABLE };
  const { changeId } = preview.change;
  if ((await keptRows(store, request.planId, diff, true)).length > 0)
    return { kind: "done", result: { status: "life-happened-confirm", changeId } };
  const applyCommand = await stamp("apply");
  const applied = await repository.apply({
    command: applyCommand,
    planId: request.planId,
    changeId,
    expectedVersion: active.version,
    decision: "apply",
    nowMs: applyCommand.nowMs,
    todayDateKey: () => todayDateKey,
    mirrorJobId: deps.identity.newUlid(),
    admitChange: async () => ({
      mutablePinnedWorkoutIds: today.original.kind === "ftp-test" ? [today.original.id] : [],
    }),
    materialize: (snapshotJson, currentWorkouts, diffIds) =>
      materializePlanChange({
        snapshotJson,
        currentWorkouts,
        diffIds,
        planId: request.planId,
        command: applyCommand,
        newId: () => deps.identity.newUlid(),
      }),
  });
  if (applied.status !== "applied") return { kind: "done", result: UNAVAILABLE };
  return { kind: "applied", changeId, version: applied.version };
}

export async function lifeHappenedTap(
  deps: TapDeps,
  request: PlanCalendarLifeHappenedParams,
): Promise<PlanCalendarRpcResult> {
  const sinceMs = deps.now();
  const todayDateKey = deps.todayDateKey();
  const before = await planWorkoutIds(deps.store, request.planId);
  const coach = await pendingCoachChange(deps.store, request.planId);
  const inside = await deps.store.transaction(() => tapInside(deps, request, todayDateKey));
  if (inside.kind === "done") return inside.result;
  if (coach !== null)
    await deps.changes.repropose({
      planId: request.planId,
      expectedVersion: inside.version,
      intent: coach.intent,
      premises: coach.premises.filter((premise) => premise.id === "request"),
    });
  const change = { planId: request.planId, changeId: inside.changeId, sinceMs, before };
  return {
    status: "life-happened-applied",
    changeId: inside.changeId,
    version: inside.version,
    intervals: await planChangeIntervals(deps, change),
  };
}
