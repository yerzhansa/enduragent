export const COMPACTION_DEBOUNCE_MS = 30_000;
export const COMPACTION_RETRY_DELAYS_MS: readonly number[] = [60_000, 600_000];
export const COMPACTION_MAX_FAILURES = 3;
export const MAINTENANCE_MODEL_CALLS_PER_DAY = 12;

export type CompactionOutcome =
  | { readonly status: "idle" }
  | { readonly status: "stale" }
  | { readonly status: "aborted" }
  | { readonly status: "committed"; readonly firstSeq: number; readonly kind: "summary" | "digest" }
  | { readonly status: "failed"; readonly firstSeq: number };

export interface CompactionRunContext {
  readonly signal: AbortSignal;
  failuresFor(firstSeq: number): number;
  hasSavedOlderPart(firstSeq: number): boolean;
  rememberOlderPart(firstSeq: number): void;
  modelCallsLeft(): number;
  chargeModelCalls(calls: number): void;
}

export type CompactionRunner = (context: CompactionRunContext) => Promise<CompactionOutcome>;

export interface CompactionControl {
  attach(runner: CompactionRunner): void;
  turnStarted(): void;
  turnEnded(): void;
}

export interface CompactionSchedulerOptions {
  readonly localDay: () => string;
  readonly modelCallsOn?: (localDay: string) => number;
  readonly onError: (error: unknown) => void;
  readonly debounceMs?: number;
}

type Timer = ReturnType<typeof setTimeout>;

interface DayOfCalls {
  readonly day: string;
  readonly count: number;
  readonly savedOlderPartFor?: number;
}

export class ConversationCompactionScheduler implements CompactionControl {
  private runner: CompactionRunner | undefined;
  private timer: Timer | undefined;
  private running:
    | { readonly controller: AbortController; readonly done: Promise<void> }
    | undefined;
  private turns = 0;
  private requested = false;
  private readonly failures = new Map<number, number>();
  private calls: DayOfCalls = { day: "", count: 0 };

  constructor(private readonly options: CompactionSchedulerOptions) {}

  attach(runner: CompactionRunner): void {
    this.runner = runner;
    this.calls = { ...this.calls, savedOlderPartFor: undefined };
    if (this.requested) this.schedule(0);
  }

  request(): void {
    this.requested = true;
    if (this.runner !== undefined) this.schedule(0);
  }

  turnStarted(): void {
    this.turns += 1;
    this.cancelTimer();
    this.running?.controller.abort();
  }

  turnEnded(): void {
    this.turns = Math.max(0, this.turns - 1);
    if (this.turns === 0) this.schedule(this.options.debounceMs ?? COMPACTION_DEBOUNCE_MS);
  }

  stop(): void {
    this.cancelTimer();
    this.runner = undefined;
    this.running?.controller.abort();
  }

  settled(): Promise<void> {
    return this.running?.done ?? Promise.resolve();
  }

  private cancelTimer(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(delayMs: number): void {
    this.cancelTimer();
    const timer = setTimeout(() => {
      this.timer = undefined;
      this.fire();
    }, delayMs);
    if (typeof timer === "object" && "unref" in timer) timer.unref();
    this.timer = timer;
  }

  private fire(): void {
    const runner = this.runner;
    if (runner === undefined || this.turns > 0) return;
    if (this.running !== undefined) {
      this.requested = true;
      return;
    }
    this.requested = false;
    const controller = new AbortController();
    const done = this.run(runner, controller).finally(() => {
      this.running = undefined;
      if (this.requested && this.turns === 0) this.schedule(0);
    });
    this.running = { controller, done };
  }

  private async run(runner: CompactionRunner, controller: AbortController): Promise<void> {
    let outcome: CompactionOutcome;
    try {
      outcome = await runner({
        signal: controller.signal,
        failuresFor: (firstSeq) => this.failures.get(firstSeq) ?? 0,
        hasSavedOlderPart: (firstSeq) => this.callsToday().savedOlderPartFor === firstSeq,
        rememberOlderPart: (firstSeq) => {
          this.calls = { ...this.callsToday(), savedOlderPartFor: firstSeq };
        },
        modelCallsLeft: () =>
          Math.max(0, MAINTENANCE_MODEL_CALLS_PER_DAY - this.callsToday().count),
        chargeModelCalls: (calls) => {
          const today = this.callsToday();
          this.calls = { ...today, count: today.count + calls };
        },
      });
    } catch (error) {
      this.options.onError(error);
      return;
    }
    if (outcome.status === "committed") {
      this.failures.delete(outcome.firstSeq);
      if (this.turns === 0) this.schedule(0);
      return;
    }
    if (outcome.status !== "failed") return;
    const failures = (this.failures.get(outcome.firstSeq) ?? 0) + 1;
    this.failures.set(outcome.firstSeq, failures);
    const delay = COMPACTION_RETRY_DELAYS_MS[failures - 1];
    if (delay !== undefined && this.turns === 0) this.schedule(delay);
  }

  private callsToday(): DayOfCalls {
    const day = this.options.localDay();
    if (this.calls.day !== day) this.calls = { day, count: this.options.modelCallsOn?.(day) ?? 0 };
    return this.calls;
  }
}
