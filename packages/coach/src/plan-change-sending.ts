import type {
  PlanChangeApplyResult,
  PlanChangeApplyRpcParams,
  PlanChangeApplyRpcResult,
  PlanChangeIntervals,
} from "@enduragent/coach-contract";
import {
  icuCopyTargets,
  rideHoldsCopy,
  storedIcuCopy,
  type IcuCopy,
  type IcuCopyTarget,
} from "@enduragent/engine/calendar";
import {
  PlanChangeEnvelopeSchema,
  createPlanCalendarMirrorRepository,
  createPlanReconciliationRepository,
  createPlanWorkoutMatchRepository,
  type PlanIcuCopyRecord,
} from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import { createLegacyPlanRepository } from "@enduragent/kernel-node/planning";
import { z } from "zod";
import { matchedToRide } from "./plan-calendar-move.js";
import { draftIdOf } from "./plan-calendar-edit.js";
import { readPlanWorkoutDescriber } from "./plan-workout-description.js";
import { settledWithin } from "./settled-within.js";

export const PLAN_CHANGE_SEND_WAIT_MS = 10_000;

export interface PlanChangeSendingDeps {
  readonly store: SqlStore & Pick<MigratorStore, "transaction">;
  readonly calendarConnected: () => boolean;
  readonly todayDateKey: () => number;
  readonly now: () => number;
  readonly changed: () => Promise<void>;
  readonly ftp: { athleteId(): string | null };
  readonly sendWaitMs?: number;
}

export type PlanChangeVerdictDeps = Pick<
  PlanChangeSendingDeps,
  "store" | "calendarConnected" | "todayDateKey" | "ftp"
>;

interface Tally {
  written: number;
  later: number;
  missing: number;
}

interface SentChange {
  readonly planId: string;
  readonly changeId: string;
  readonly sinceMs: number;
  readonly before: ReadonlySet<string>;
}

function sentByPlan(copy: IcuCopy): boolean {
  return copy.kind === "on-icu" && copy.baseline.owner === "plan";
}

function athleteOwns(copy: IcuCopy): boolean {
  return (
    copy.kind === "removed-by-you" ||
    copy.kind === "kept-as-yours" ||
    copy.kind === "changed-in-icu" ||
    copy.kind === "moving-by-you" ||
    (copy.kind === "on-icu" && copy.baseline.owner === "athlete-edit")
  );
}

function countWorkout(
  tally: Tally,
  target: IcuCopyTarget | undefined,
  copy: IcuCopy,
  matched: boolean,
): void {
  if (athleteOwns(copy)) return;
  if (target === undefined || target.plan.kind === "withdraw") {
    tally.later += 1;
    if (sentByPlan(copy)) tally.missing += 1;
    return;
  }
  if (rideHoldsCopy(copy, target.plan, matched)) return;
  if (copy.kind === "on-icu" && copy.baseline.planFingerprint === target.plan.planFingerprint) {
    tally.written += 1;
  } else {
    tally.missing += 1;
  }
}

function countRemoved(tally: Tally, record: PlanIcuCopyRecord | undefined, sinceMs: number): void {
  if (record === undefined) return;
  const copy = storedIcuCopy(record);
  if (athleteOwns(copy)) return;
  if (sentByPlan(copy)) tally.missing += 1;
  else if (record.updatedAtMs >= sinceMs && record.lastWrite.kind === "ok") tally.written += 1;
}

async function changedDraftIds(
  store: SqlStore,
  planId: string,
  changeId: string,
): Promise<ReadonlySet<string>> {
  const row = await store.get(
    "SELECT diff_json FROM plan_change WHERE id=? AND plan_id=? AND status='applied'",
    [changeId, planId],
  );
  if (row === undefined) return new Set();
  const envelope = PlanChangeEnvelopeSchema.parse(JSON.parse(z.string().parse(row.diff_json)));
  return new Set(envelope.diff.map((entry) => entry.workoutId));
}

function verdict(tally: Tally): PlanChangeIntervals {
  if (tally.missing > 0) return "waiting";
  if (tally.written > 0) return tally.later > 0 ? "written-later-weeks" : "written";
  return tally.later > 0 ? "later-weeks" : "unchanged";
}

export async function planWorkoutIds(
  store: PlanChangeSendingDeps["store"],
  planId: string,
): Promise<Set<string>> {
  const workouts = await createLegacyPlanRepository(store).readWorkouts(planId);
  return new Set(workouts.map((workout) => workout.id));
}

async function sentVerdict(
  deps: PlanChangeVerdictDeps,
  change: SentChange,
): Promise<PlanChangeIntervals> {
  const plan = await createLegacyPlanRepository(deps.store).read(change.planId);
  if (plan === undefined || plan.status !== "active") return "waiting";
  const workouts = await createLegacyPlanRepository(deps.store).readWorkouts(plan.id);
  const barrier = await createPlanReconciliationRepository(deps.store).readCleanupBarrier();
  const today = deps.todayDateKey();
  const input = {
    plan,
    workouts,
    todayDateKey: today,
    firstEligibleDateKey: Math.max(today, barrier?.windowStartDateKey ?? today),
  };
  const due = await icuCopyTargets(input, {
    mirror: createPlanCalendarMirrorRepository(deps.store),
    describe: await readPlanWorkoutDescriber({
      store: deps.store,
      athleteId: deps.ftp.athleteId(),
    }),
  });
  const matched = new Set(
    (await createPlanWorkoutMatchRepository(deps.store).readForPlan(plan.id))
      .filter(matchedToRide)
      .map((match) => match.planWorkoutId),
  );
  const draftIds = await changedDraftIds(deps.store, plan.id, change.changeId);
  const targets = new Map(due.targets.map((target) => [target.planWorkoutId, target]));
  const tally: Tally = { written: 0, later: 0, missing: 0 };
  for (const workout of workouts) {
    if (workout.origin !== "coach" || workout.dateKey < input.firstEligibleDateKey) continue;
    if (!draftIds.has(draftIdOf(workout.structureJson) ?? "")) continue;
    const copy = storedIcuCopy(due.copies.get(workout.id));
    countWorkout(tally, targets.get(workout.id), copy, matched.has(workout.id));
  }
  const after = new Set(workouts.map((workout) => workout.id));
  for (const id of change.before) {
    if (!after.has(id)) countRemoved(tally, due.copies.get(id), change.sinceMs);
  }
  return verdict(tally);
}

export async function planChangeIntervalsNow(
  deps: PlanChangeVerdictDeps,
  change: SentChange,
): Promise<PlanChangeIntervals> {
  if (!deps.calendarConnected()) return "not-connected";
  try {
    return await sentVerdict(deps, change);
  } catch {
    return "waiting";
  }
}

export async function planChangeIntervals(
  deps: PlanChangeSendingDeps,
  change: SentChange,
): Promise<PlanChangeIntervals> {
  if (!deps.calendarConnected()) return "not-connected";
  try {
    await settledWithin(deps.changed, deps.sendWaitMs ?? PLAN_CHANGE_SEND_WAIT_MS);
  } catch {
    return "waiting";
  }
  return planChangeIntervalsNow(deps, change);
}

export function applyReportingIntervals(
  apply: (request: PlanChangeApplyRpcParams) => Promise<PlanChangeApplyResult>,
  deps: PlanChangeSendingDeps,
): (request: PlanChangeApplyRpcParams) => Promise<PlanChangeApplyRpcResult> {
  return async (request) => {
    const sinceMs = deps.now();
    const before = await planWorkoutIds(deps.store, request.planId);
    const result = await apply(request);
    if (result.status !== "applied") {
      void deps.changed();
      return result;
    }
    const { planId } = request;
    const change = { planId, changeId: result.changeId, sinceMs, before };
    return { ...result, intervals: await planChangeIntervals(deps, change) };
  };
}
