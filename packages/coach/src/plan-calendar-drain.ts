import { cleanupPlanMirror, type PlanMirrorCalendarPort } from "@enduragent/engine";
import {
  cleanupPlanCalendar,
  dueWindow,
  firstChangeSetWeeks,
  mirrorPlanCalendar,
  observeIcuCopies,
  readWeekDelivery,
  saveWeekDelivery,
  type CalendarMirrorPort,
  type DescribeWorkout,
} from "@enduragent/engine/calendar";
import {
  addCivilDays,
  createPlanCalendarMirrorRepository,
  createPlanCleanupHoldRepository,
  createPlanReconciliationRepository,
  createPlanWorkoutMatchRepository,
  type PlanIcuWriteErrorCode,
  type PlanReconciliationErrorCode,
  type PlanReconciliationJobRecord,
  type PlanReconciliationRepository,
} from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import { createLegacyPlanRepository } from "@enduragent/kernel-node/planning";
import { matchedToRide } from "./plan-calendar-move.js";
import {
  FtpUnreadableError,
  PLAN_WORKOUT_DESCRIBERS,
  readPlanWorkoutDescriber,
} from "./plan-workout-description.js";

export interface PlanCalendarDrain {
  kick(options?: { reclaimRunning?: boolean }): Promise<void>;
  idle(): Promise<void>;
  close(): Promise<void>;
}

export type Later = (delayMs: number, run: () => void) => () => void;

export const MIRROR_FAILURE_BUDGET = 5;
export const CLEANUP_BACKGROUND_TRIES = 5;
const BACKGROUND_RETRY_MS = 900_000;
const SHORTEST_WAIT_MS = 1_000;
const HELD_OBSERVE_MS = 300_000;

function failureEvent(error: unknown): string {
  return error instanceof FtpUnreadableError
    ? "plan_calendar_ftp_unreadable"
    : "plan_calendar_drain_failed";
}

function jobErrorCode(failure: PlanIcuWriteErrorCode | undefined): PlanReconciliationErrorCode {
  if (failure === "calendar-create-failed" || failure === "calendar-delete-failed") return failure;
  return "calendar-verification-failed";
}

async function retireJob(
  repository: PlanReconciliationRepository,
  jobId: string,
  nowMs: number,
): Promise<void> {
  for (const item of await repository.readItems(jobId)) await repository.deleteItem(item.id);
  await repository.beginAttempt(jobId, nowMs);
  await repository.verifyJob(jobId, nowMs);
}

async function ledgerWindow(
  store: SqlStore & Pick<MigratorStore, "transaction">,
  planId: string,
  today: number,
): Promise<{ readonly endDateKey: number } | null> {
  const plan = await createLegacyPlanRepository(store).read(planId);
  if (plan === undefined || plan.status !== "active") return null;
  return dueWindow({ plan, workouts: [], todayDateKey: today, firstEligibleDateKey: today });
}

async function todaysMirrorJob(
  repository: PlanReconciliationRepository,
  input: {
    readonly planId: string;
    readonly todayDateKey: number;
    readonly windowEndDateKey: number;
    readonly newId: () => string;
    readonly nowMs: number;
  },
): Promise<PlanReconciliationJobRecord> {
  return repository.createOrGetJob({
    id: input.newId(),
    planId: input.planId,
    kind: "mirror",
    windowStartDateKey: input.todayDateKey,
    windowEndDateKey: input.windowEndDateKey,
    createdAtMs: input.nowMs,
  });
}

function unrefLater(delayMs: number, run: () => void): () => void {
  const timer = setTimeout(run, delayMs);
  timer.unref?.();
  return () => clearTimeout(timer);
}

function hasTransactions(store: SqlStore): store is SqlStore & Pick<MigratorStore, "transaction"> {
  return "transaction" in store && typeof store.transaction === "function";
}

export function kickDrainAfter(drain: Pick<PlanCalendarDrain, "kick">, closing: () => boolean) {
  return <Args extends unknown[], Result>(operation: (...args: Args) => Promise<Result>) =>
    async (...args: Args): Promise<Result> => {
      const result = await operation(...args);
      if (!closing()) void drain.kick();
      return result;
    };
}

export function createPlanCalendarDrain(deps: {
  store: SqlStore;
  calendar: PlanMirrorCalendarPort & { readonly mirror: CalendarMirrorPort };
  calendarConnected: () => boolean;
  identity: { newUlid(): string };
  todayDateKey: () => number;
  now: () => number;
  logger: { warn(event: string, fields?: Record<string, unknown>): void };
  ftp: { readonly athleteId: () => string | null };
  later?: Later;
}): PlanCalendarDrain {
  let active: Promise<void> | undefined;
  const observedAt = new Map<string, number>();
  let rerun = false;
  let reclaimRunning = false;
  let closed = false;
  let cancelNextTry: (() => void) | undefined;
  const later = deps.later ?? unrefLater;

  const run = async (reclaim: boolean): Promise<number | undefined> => {
    const { store } = deps;
    if (!hasTransactions(store))
      throw new TypeError("Calendar reconciliation requires transactions.");
    const repository = createPlanReconciliationRepository(store);
    const plans = createLegacyPlanRepository(store);
    const engine = {
      repository,
      calendar: deps.calendar,
      identity: { newId: () => deps.identity.newUlid() },
      now: deps.now,
    };
    const today = deps.todayDateKey();
    await store.transaction(() =>
      createPlanCleanupHoldRepository(store).releaseOrphans({
        closedOnDateKey: today,
        nowMs: deps.now(),
        newId: () => deps.identity.newUlid(),
      }),
    );
    const jobs = await repository.listRunnable({
      nowMs: deps.now(),
      leaseMs: reclaim ? 0 : 300_000,
      maxFailures: MIRROR_FAILURE_BUDGET,
      cleanupTries: CLEANUP_BACKGROUND_TRIES,
      cleanupRetryMs: BACKGROUND_RETRY_MS,
    });
    const mirrorDeps = {
      calendar: deps.calendar.mirror,
      workouts: (planId: string) => plans.readWorkouts(planId),
      mirror: createPlanCalendarMirrorRepository(store),
      reconciliation: repository,
      describers: PLAN_WORKOUT_DESCRIBERS,
      now: deps.now,
    };
    let described: Promise<DescribeWorkout> | undefined;
    const withDescriber = async () => ({
      ...mirrorDeps,
      describe: await (described ??= readPlanWorkoutDescriber({
        store,
        athleteId: deps.ftp.athleteId(),
      })),
    });
    for (const planId of await createPlanCleanupHoldRepository(store).readHeldPlanIds()) {
      const seenAt = observedAt.get(planId);
      if (seenAt !== undefined && deps.now() - seenAt < HELD_OBSERVE_MS) continue;
      observedAt.set(planId, deps.now());
      const held = await plans.read(planId);
      if (held === undefined) continue;
      const window = {
        planId,
        workouts: await plans.readWorkouts(planId),
        startDateKey: addCivilDays(today, 1),
        endDateKey: addCivilDays(held.startDateKey, held.totalWeeks * 7 - 1),
      };
      if (window.startDateKey > window.endDateKey) continue;
      try {
        await observeIcuCopies(window, await withDescriber());
      } catch (error) {
        deps.logger.warn(failureEvent(error), { planId, kind: "held", error });
      }
    }
    for (const job of jobs) {
      try {
        const chatPlan = await store.get("SELECT plan_id FROM planning_plan WHERE plan_id=?", [
          job.planId,
        ]);
        if (job.kind === "cleanup" && chatPlan !== undefined) {
          await cleanupPlanCalendar(job, mirrorDeps);
          continue;
        }
        if (job.kind === "cleanup") {
          await cleanupPlanMirror(
            {
              planId: job.planId,
              todayDateKey: today,
              startDateKey: job.windowStartDateKey,
              endDateKey: job.windowEndDateKey,
            },
            engine,
          );
          continue;
        }
        if (chatPlan === undefined) continue;
        const delivery = await mirrorDeps.mirror.readDelivery(job.planId);
        if (delivery?.stateKind === "waiting-for-first-approve") continue;
        const ledger = await ledgerWindow(store, job.planId, today);
        if (
          ledger !== null &&
          job.windowStartDateKey === today &&
          job.windowEndDateKey === ledger.endDateKey
        ) {
          continue;
        }
        await retireJob(repository, job.id, deps.now());
      } catch (error) {
        deps.logger.warn("plan_calendar_drain_failed", { jobId: job.id, kind: job.kind, error });
        const current = await repository.readJob(job.id);
        if (current?.status === "running" || current?.status === "retrying") {
          await repository.failJob(job.id, "calendar-verification-failed", deps.now());
        }
      }
    }
    const due = await store.transaction(async () => {
      const activePlan = await store.get(
        "SELECT plan_id, version FROM planning_plan WHERE status='active'",
      );
      if (typeof activePlan?.plan_id !== "string") return null;
      const plan = await plans.read(activePlan.plan_id);
      if (plan === undefined || plan.status !== "active") return null;
      if ((await mirrorDeps.mirror.readDelivery(plan.id)) === undefined) {
        await saveWeekDelivery(
          mirrorDeps.mirror,
          plan.id,
          { kind: "approved", firstSetWeeks: firstChangeSetWeeks(plan, today), approvedWeeks: [] },
          deps.now(),
        );
      }
      const delivery = await readWeekDelivery(mirrorDeps.mirror, plan.id);
      if (delivery.kind === "waiting-for-first-approve") return null;
      const barrier = await repository.readCleanupBarrier();
      if (barrier !== undefined && barrier.status !== "verified") return null;
      const input = {
        plan,
        workouts: await plans.readWorkouts(plan.id),
        todayDateKey: today,
        firstEligibleDateKey: Math.max(today, barrier?.windowStartDateKey ?? today),
        matchedWorkoutIds: new Set(
          (await createPlanWorkoutMatchRepository(store).readForPlan(plan.id))
            .filter(matchedToRide)
            .map((match) => match.planWorkoutId),
        ),
      };
      const window = dueWindow(input);
      return window === null ? null : { version: activePlan.version, plan, input, window };
    });
    if (due === null) return;
    const { plan, input, window } = due;
    const job = await todaysMirrorJob(repository, {
      planId: plan.id,
      todayDateKey: today,
      windowEndDateKey: window.endDateKey,
      newId: () => deps.identity.newUlid(),
      nowMs: deps.now(),
    });
    if (job.status === "verified") await repository.reopenJob(job.id, deps.now());
    await repository.beginAttempt(job.id, deps.now());
    let settled: PlanReconciliationJobRecord;
    try {
      const result = await mirrorPlanCalendar(input, await withDescriber());
      if (result.kind === "list-failed") {
        settled = await repository.failJob(job.id, "calendar-list-failed", deps.now());
      } else if (result.kind === "ran" && result.failures.length > 0) {
        settled = await repository.failJob(job.id, jobErrorCode(result.failures[0]), deps.now());
      } else {
        settled = await repository.verifyJob(job.id, deps.now());
      }
    } catch (error) {
      deps.logger.warn(failureEvent(error), { planId: plan.id, kind: "mirror", error });
      settled = await repository.failJob(job.id, "calendar-verification-failed", deps.now());
    }
    const current = await store.get("SELECT version FROM planning_plan WHERE plan_id=?", [plan.id]);
    if (current?.version !== due.version) rerun = true;
    return settled.status === "failed" && settled.failureCount < MIRROR_FAILURE_BUDGET
      ? settled.updatedAtMs + BACKGROUND_RETRY_MS
      : undefined;
  };

  const scheduleNextTry = async (mirrorTryAtMs: number | undefined): Promise<void> => {
    cancelNextTry?.();
    cancelNextTry = undefined;
    const { store } = deps;
    if (!hasTransactions(store)) return;
    const cleanupTryAtMs = await createPlanReconciliationRepository(store).readNextCleanupTryAtMs({
      cleanupTries: CLEANUP_BACKGROUND_TRIES,
      cleanupRetryMs: BACKGROUND_RETRY_MS,
    });
    const due = Math.min(cleanupTryAtMs ?? Infinity, mirrorTryAtMs ?? Infinity);
    if (due === Infinity || closed) return;
    cancelNextTry = later(Math.max(SHORTEST_WAIT_MS, due - deps.now()), () => {
      cancelNextTry = undefined;
      void drain.kick();
    });
  };

  const drain: PlanCalendarDrain = {
    kick(options) {
      reclaimRunning ||= options?.reclaimRunning === true;
      if (closed || !deps.calendarConnected()) return Promise.resolve();
      if (active !== undefined) {
        rerun = true;
        return Promise.resolve();
      }
      rerun = false;
      active = Promise.resolve().then(async () => {
        try {
          let mirrorTryAtMs: number | undefined;
          for (;;) {
            const reclaim = reclaimRunning;
            reclaimRunning = false;
            mirrorTryAtMs = await run(reclaim).catch((error: unknown) => {
              deps.logger.warn("plan_calendar_drain_failed", { error });
              return undefined;
            });
            if (!rerun || !deps.calendarConnected()) break;
            rerun = false;
          }
          await scheduleNextTry(mirrorTryAtMs).catch((error: unknown) => {
            deps.logger.warn("plan_calendar_drain_failed", { error });
          });
        } finally {
          active = undefined;
        }
      });
      return active;
    },
    async idle() {
      while (active !== undefined) await active;
    },
    async close() {
      closed = true;
      cancelNextTry?.();
      cancelNextTry = undefined;
      await drain.idle();
    },
  };
  return drain;
}
