import type { PlanCalendarOldPlanCleanup, PlanCalendarRpcResult } from "@enduragent/coach-contract";
import { sendingFailures } from "./approval";
import { SENDING_POLL_MS, SENDING_POLLS } from "./approve-controller";
import type { CalendarRefresh } from "./controller";
import type { PlanCalendarRead } from "./grid";

type FailedCleanup = Extract<PlanCalendarOldPlanCleanup, { status: "failed" }>;
type Closed = PlanCalendarOldPlanCleanup["closed"];

export type CleanupStep =
  | { readonly kind: "removing"; readonly count: number }
  | { readonly kind: "checking"; readonly count: number }
  | { readonly kind: "sending"; readonly count: number };

export type CleanupBannerState =
  | { readonly kind: "hidden" }
  | {
      readonly kind: "failed";
      readonly closed: Closed;
      readonly left: number;
      readonly failedAtMs: number;
      readonly reason: FailedCleanup["reason"];
    }
  | {
      readonly kind: "retrying";
      readonly closed: Closed;
      readonly left: number;
      readonly step: CleanupStep;
    };

export const CLEANUP_BANNER_HIDDEN: CleanupBannerState = Object.freeze({ kind: "hidden" });

export interface CleanupController {
  pageOpened(): void;
  pageClosed(): void;
  windowShown(visible: boolean): void;
  observe(read: PlanCalendarRead, refresh: CalendarRefresh): void;
  keepShowing(): void;
  retry(): Promise<void>;
  dispose(): void;
}

export interface CleanupControllerDeps {
  sendAgain(): Promise<PlanCalendarRpcResult>;
  refresh(): void;
  later(delayMs: number, run: () => void): () => void;
  publish(state: CleanupBannerState): void;
}

interface Run {
  readonly weeks: readonly number[];
  readonly closed: Closed;
  readonly count: number;
  readonly step: CleanupStep;
  readonly sent: boolean;
  readonly polls: number;
}

export const CLEANUP_WATCH_POLLS = SENDING_POLLS * 2;
export const CLEANUP_BANNER_REREAD_MS = 15_000;

function failedCleanup(read: PlanCalendarRead | null): FailedCleanup | null {
  const cleanup = read?.oldPlanCleanup ?? null;
  return cleanup?.status === "failed" ? cleanup : null;
}

function removalStep(left: number, count: number): CleanupStep {
  return left > 0 ? { kind: "removing", count: left } : { kind: "checking", count };
}

function dueWeeks(read: PlanCalendarRead): readonly number[] {
  return (read.plan?.weeks ?? [])
    .filter((week) => week.status.kind === "due")
    .map((week) => week.index);
}

export function createCleanupController(deps: CleanupControllerDeps): CleanupController {
  let state: CleanupBannerState = CLEANUP_BANNER_HIDDEN;
  let latest: PlanCalendarRead | null = null;
  let keep = false;
  let run: Run | null = null;
  let watched = 0;
  let cancelTimer: (() => void) | null = null;
  let onPage = false;
  let visible = true;
  let disposed = false;

  const publish = (next: CleanupBannerState): void => {
    if (disposed) return;
    state = next;
    deps.publish(next);
  };

  const cancel = (): void => {
    cancelTimer?.();
    cancelTimer = null;
  };

  const after = (delayMs: number, next: () => void): void => {
    cancel();
    if (disposed || !onPage || !visible) return;
    cancelTimer = deps.later(delayMs, () => {
      cancelTimer = null;
      next();
    });
  };

  const stop = (): void => {
    run = null;
    cancel();
  };

  const shown = (read: PlanCalendarRead | null): CleanupBannerState => {
    const failed = failedCleanup(read);
    if (failed === null || (failed.quiet && !keep)) return CLEANUP_BANNER_HIDDEN;
    return {
      kind: "failed",
      closed: failed.closed,
      left: failed.left,
      failedAtMs: failed.failedAtMs,
      reason: failed.reason,
    };
  };

  const poll = (next: Run): void => {
    run = next;
    publish({ kind: "retrying", closed: next.closed, left: next.count, step: next.step });
    after(SENDING_POLL_MS, () => {
      if (run === next) deps.refresh();
    });
  };

  const watch = (read: PlanCalendarRead | null): void => {
    cancel();
    if (read === null || read.oldPlanCleanup === null || state.kind === "failed") watched = 0;
    if (read === null || read.oldPlanCleanup === null) return;
    if (state.kind === "failed" || read.oldPlanCleanup.status === "failed") {
      after(CLEANUP_BANNER_REREAD_MS, () => {
        if (run === null) deps.refresh();
      });
      return;
    }
    if (state.kind !== "hidden" || watched >= CLEANUP_WATCH_POLLS) return;
    after(SENDING_POLL_MS, () => {
      if (run !== null) return;
      watched += 1;
      deps.refresh();
    });
  };

  const show = (read: PlanCalendarRead): void => {
    const next = shown(read);
    const stillTrying =
      next.kind === "hidden" &&
      state.kind === "failed" &&
      read.oldPlanCleanup?.status === "running";
    if (!stillTrying) publish(next);
    watch(read);
  };

  const settle = (read: PlanCalendarRead | null): void => {
    stop();
    publish(shown(read));
    watch(read);
  };

  const advance = (current: Run, read: PlanCalendarRead): void => {
    const cleanup = read.oldPlanCleanup;
    if (cleanup?.status === "failed") {
      settle(read);
      return;
    }
    if (cleanup?.status === "running") {
      poll({ ...current, step: removalStep(cleanup.left, current.count) });
      return;
    }
    const waiting = sendingFailures(read, current.weeks).waiting.length;
    if (waiting > 0 && current.polls < SENDING_POLLS) {
      poll({ ...current, step: { kind: "sending", count: waiting }, polls: current.polls + 1 });
      return;
    }
    settle(read);
  };

  return {
    pageOpened() {
      onPage = true;
      watched = 0;
    },
    pageClosed() {
      onPage = false;
      cancel();
    },
    windowShown(shownNow) {
      visible = shownNow;
      if (!shownNow) cancel();
      else if (onPage) deps.refresh();
    },
    observe(read, refresh) {
      if (refresh === "refreshing") return;
      const current = run;
      if (refresh === "failed") {
        if (current === null) watch(latest);
        if (current?.sent !== true) return;
        if (current.polls < SENDING_POLLS) poll({ ...current, polls: current.polls + 1 });
        else settle(latest);
        return;
      }
      latest = read;
      if (read.oldPlanCleanup === null) keep = false;
      if (current === null) show(read);
      else if (current.sent) advance(current, read);
    },
    keepShowing() {
      keep = true;
      if (run !== null) return;
      publish(shown(latest));
      watch(latest);
    },
    async retry() {
      const failed = state;
      const read = latest;
      if (failed.kind !== "failed" || read === null || run !== null) return;
      keep = true;
      const started: Run = {
        weeks: dueWeeks(read),
        closed: failed.closed,
        count: failed.left,
        step: removalStep(failed.left, failed.left),
        sent: false,
        polls: 0,
      };
      run = started;
      publish({
        kind: "retrying",
        closed: started.closed,
        left: started.count,
        step: started.step,
      });
      try {
        await deps.sendAgain();
      } catch {
        if (run !== started) return;
        stop();
        publish(failed);
        return;
      }
      if (run !== started) return;
      run = { ...started, sent: true };
      deps.refresh();
    },
    dispose() {
      disposed = true;
      stop();
    },
  };
}
