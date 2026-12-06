import { join } from "node:path";
import { safeReadJson } from "../../io/safe-read-json.js";
import { SchedulerStateSchema, type SchedulerState } from "../schemas/scheduler.js";
import type { RunSyncOpts, SyncResult } from "./run-sync.js";
import type { Clock } from "../../concurrency/clock.js";

export interface SchedulerDeps {
  readonly dataDir: string;
  readonly runSync: (opts: RunSyncOpts) => Promise<SyncResult>;
  readonly intervalMs: number;
  readonly now?: () => Date;
  readonly clock?: Partial<Clock>;
}

export class Scheduler {
  private timerHandle: unknown = null;
  private started = false;
  private stopped = false;
  private nextDelay = 0;
  private readonly nowFn: () => Date;
  private readonly setTimeoutFn: (fn: () => void, ms: number) => unknown;
  private readonly clearTimeoutFn: (handle: unknown) => void;

  constructor(private readonly deps: SchedulerDeps) {
    this.nowFn = deps.clock?.now ?? deps.now ?? (() => new Date());
    this.setTimeoutFn = deps.clock?.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimeoutFn =
      deps.clock?.clearTimeout ??
      ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  start(): void {
    if (this.stopped || this.started) return;
    this.started = true;

    const state = safeReadJson<SchedulerState>(
      join(this.deps.dataDir, ".scheduler.json"),
      SchedulerStateSchema,
    );
    const dueInMs =
      state === null || state.next_sync_at === null
        ? 0
        : new Date(state.next_sync_at).getTime() - this.nowFn().getTime();
    this.nextDelay = dueInMs > 0 ? dueInMs : this.deps.intervalMs;

    this.scheduleNext();
  }

  stop(): void {
    this.stopped = true;
    if (this.timerHandle !== null) {
      this.clearTimeoutFn(this.timerHandle);
      this.timerHandle = null;
    }
  }

  private scheduleNext(): void {
    this.timerHandle = this.setTimeoutFn(async () => {
      this.timerHandle = null;
      try {
        await this.deps.runSync({ caller: "scheduled" });
      } catch (err) {
        console.warn(
          `Reference: scheduler tick threw (${err instanceof Error ? err.message : String(err)}). Continuing.`,
        );
      }
      if (!this.stopped) {
        this.nextDelay = this.deps.intervalMs;
        this.scheduleNext();
      }
    }, this.nextDelay);

    const handle = this.timerHandle as { unref?: () => void } | null;
    if (handle !== null && typeof handle.unref === "function") {
      handle.unref();
    }
  }
}
