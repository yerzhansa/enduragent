import {
  createWallClockScheduler,
  type WallClockSchedulerDependencies,
} from "../daemon/scheduler.js";
import { createMorningChecks, type MorningCheckDeps } from "./morning-check.js";

export const MORNING_CHECK_CADENCE_MS = 5 * 60_000;

export interface ProactiveCardsInput extends MorningCheckDeps {
  readonly rideDebriefsAfterSync: () => Promise<void>;
  readonly enabled: boolean;
  readonly closing: () => boolean;
  readonly scheduler?: Partial<WallClockSchedulerDependencies>;
}

export interface ProactiveCards {
  start(): void;
  afterSync<Args extends unknown[], Result>(
    operation: (...args: Args) => Promise<Result>,
  ): (...args: Args) => Promise<Result>;
  settled(): Promise<void>;
  close(): Promise<void>;
}

export function createProactiveCards(input: ProactiveCardsInput): ProactiveCards {
  const morning = createMorningChecks(input);
  const scheduler = createWallClockScheduler({
    cadenceMs: MORNING_CHECK_CADENCE_MS,
    run: () => morning.consider(),
    dependencies: input.scheduler,
  });
  let pending: Promise<void> = Promise.resolve();
  let started = false;
  const queue = (work: () => Promise<void>): void => {
    if (!started || input.closing()) return;
    pending = pending.then(work);
  };
  return {
    start() {
      if (!input.enabled || started) return;
      started = true;
      scheduler.start();
      queue(() => morning.consider());
    },
    afterSync(operation) {
      return async (...args) => {
        const result = await operation(...args);
        queue(async () => {
          await input.rideDebriefsAfterSync();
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
