import type { WeekReviewWriterPort } from "@enduragent/engine/coach-text-writer";
import {
  createWallClockScheduler,
  type WallClockSchedulerDependencies,
} from "../daemon/scheduler.js";
import type { PlanCalendarEditDeps } from "../plan-calendar-edit.js";
import { considerMissedWorkout } from "./missed-workout.js";
import { createMorningChecks, type MorningCheckDeps } from "./morning-check.js";
import { createSyncProblems } from "./sync-problem.js";
import { considerWeekReview } from "./week-review.js";

export const MORNING_CHECK_CADENCE_MS = 5 * 60_000;

export interface ProactiveCardsInput extends MorningCheckDeps {
  readonly coachText: MorningCheckDeps["coachText"] & WeekReviewWriterPort;
  readonly identity: PlanCalendarEditDeps["identity"];
  readonly credentialRejected: () => boolean;
  readonly rideDebriefs: {
    afterSync(): Promise<void>;
    postKept(): Promise<void>;
  };
  readonly enabled: boolean;
  readonly closing: () => boolean;
  readonly scheduler?: Partial<WallClockSchedulerDependencies>;
}

export interface ProactiveCards {
  start(): void;
  afterSync<Args extends unknown[], Result>(
    operation: (...args: Args) => Promise<Result>,
    succeeded: (result: Result) => boolean,
  ): (...args: Args) => Promise<Result>;
  settled(): Promise<void>;
  close(): Promise<void>;
}

function aborted(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function createProactiveCards(input: ProactiveCardsInput): ProactiveCards {
  const morning = createMorningChecks(input);
  const syncProblems = createSyncProblems(input);
  const scheduler = createWallClockScheduler({
    cadenceMs: MORNING_CHECK_CADENCE_MS,
    run: () => morning.consider(),
    dependencies: input.scheduler,
  });
  let pending: Promise<void> = Promise.resolve();
  let started = false;
  const queue = (work: () => Promise<void>): void => {
    if (!started || input.closing()) return;
    pending = pending.then(work).catch(() => input.logger?.warn("proactive_cards_not_posted"));
  };
  const planCards = async (): Promise<void> => {
    await considerWeekReview(input);
    await considerMissedWorkout(input);
  };
  const syncProblem = (good: boolean): void => {
    const atMs = input.now();
    queue(async () => {
      try {
        await (good ? syncProblems.succeeded() : syncProblems.failed(atMs));
      } catch {
        input.logger?.warn("sync_problem_card_not_posted");
      }
    });
  };
  return {
    start() {
      if (!input.enabled || started) return;
      started = true;
      scheduler.start();
      queue(() => input.rideDebriefs.postKept());
      queue(planCards);
      queue(() => morning.consider());
    },
    afterSync(operation, succeeded) {
      return async (...args) => {
        let result: Awaited<ReturnType<typeof operation>>;
        try {
          result = await operation(...args);
        } catch (error) {
          if (!aborted(error)) syncProblem(false);
          throw error;
        }
        syncProblem(succeeded(result));
        queue(async () => {
          await input.rideDebriefs.afterSync();
          await planCards();
          await morning.consider();
        });
        return result;
      };
    },
    settled: () => pending,
    async close() {
      await scheduler.close();
      await pending;
    },
  };
}
