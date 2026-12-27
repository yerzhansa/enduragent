import {
  PLAN_START_FTP_SYNC_WAIT_MS,
  type PlanCalendarRpcResult,
  type PlanCalendarStartFtp,
  type PlanCalendarStartFtpFailure,
  type PlanCalendarTick,
} from "@enduragent/coach-contract";
import { recordUsage } from "../usage-events/record";
import {
  approvalFor,
  comingOff,
  firstApproval,
  replacingOf,
  sendingFailures,
  type ApprovalScope,
} from "./approval";
import type { CalendarRefresh } from "./controller";
import type { PlanCalendarRead } from "./grid";

interface SheetChoice {
  readonly scope: ApprovalScope;
  readonly removeChanges?: boolean;
  readonly startFtp?: PlanCalendarStartFtp;
}

export type ApproveSheetState =
  | { readonly kind: "closed" }
  | ({ readonly kind: "open" } & SheetChoice)
  | ({ readonly kind: "approving" } & SheetChoice)
  | ({ readonly kind: "setting-ftp"; readonly startFtp: PlanCalendarStartFtp } & SheetChoice)
  | ({
      readonly kind: "ftp-failed";
      readonly startFtp: PlanCalendarStartFtp;
      readonly cause: PlanCalendarStartFtpFailure;
    } & SheetChoice)
  | {
      readonly kind: "sending";
      readonly scope: ApprovalScope;
      readonly weeks: readonly number[];
      readonly polls: number;
      readonly removing?: number;
      readonly startFtp?: PlanCalendarStartFtp;
    }
  | {
      readonly kind: "send-failed";
      readonly scope: ApprovalScope;
      readonly weeks: readonly number[];
    }
  | {
      readonly kind: "remove-failed";
      readonly scope: ApprovalScope;
      readonly weeks: readonly number[];
      readonly removing: number;
      readonly startFtp?: PlanCalendarStartFtp;
    }
  | { readonly kind: "refused"; readonly scope: ApprovalScope };

export const APPROVE_SHEET_CLOSED: ApproveSheetState = Object.freeze({ kind: "closed" });

export const SENDING_POLLS = 20;
export const SENDING_POLL_MS = 1_500;
export const FTP_SYNC_POLLS = Math.ceil(PLAN_START_FTP_SYNC_WAIT_MS / SENDING_POLL_MS);

type Sending = Extract<ApproveSheetState, { kind: "sending" }>;

function pollBudget(sending: Sending): number {
  return sending.startFtp?.kind === "icu-has" ? SENDING_POLLS + FTP_SYNC_POLLS : SENDING_POLLS;
}

export interface ApproveController {
  pageOpened(): void;
  observe(read: PlanCalendarRead, refresh: CalendarRefresh): void;
  open(scope: ApprovalScope): void;
  setRemoveChanges(remove: boolean): void;
  approve(): Promise<void>;
  notNow(): void;
  retry(): Promise<void>;
  sendByFeel(): Promise<void>;
  dispose(): void;
}

export interface ApproveControllerDeps {
  approve(input: {
    readonly planId: string;
    readonly scope: ApprovalScope;
    readonly ticked: readonly PlanCalendarTick[];
    readonly ftp?: "skip";
  }): Promise<PlanCalendarRpcResult>;
  readStartFtp(planId: string): Promise<PlanCalendarRpcResult>;
  sendAgain(): Promise<PlanCalendarRpcResult>;
  leftRemoval(): void;
  libraryChanged(): void;
  refresh(): void;
  later(run: () => void): () => void;
  publish(state: ApproveSheetState): void;
}

const NO_TIMER = (): void => undefined;

export function createApproveController(deps: ApproveControllerDeps): ApproveController {
  let state: ApproveSheetState = APPROVE_SHEET_CLOSED;
  let dismissed: "no" | "first-weeks" = "no";
  let latest: PlanCalendarRead | null = null;
  let cancelTimer: () => void = NO_TIMER;
  let disposed = false;
  let reported = false;

  const waitingCount = (scope: ApprovalScope): number =>
    latest === null ? 0 : (approvalFor(latest, scope)?.count ?? 0);

  const report = (
    result: "approved" | "not-now" | "failed",
    workoutCount: number,
    ftp: "set" | "skipped" | "none" = "none",
  ): void => {
    reported = true;
    recordUsage({
      name: "weeks_review_finished",
      properties: { result, workout_count: workoutCount, ftp },
    });
  };

  const publish = (next: ApproveSheetState): void => {
    if (disposed) return;
    if (next.kind !== "sending") {
      cancelTimer();
      cancelTimer = NO_TIMER;
    }
    const leftSending = state.kind === "sending" && next.kind !== "sending";
    state = next;
    if (leftSending) deps.libraryChanged();
    deps.publish(next);
  };

  const poll = (
    weeks: readonly number[],
    scope: ApprovalScope,
    polls: number,
    removing: number | undefined,
    startFtp?: PlanCalendarStartFtp,
  ): void => {
    publish({
      kind: "sending",
      scope,
      weeks,
      polls,
      ...(removing === undefined ? {} : { removing }),
      ...(startFtp === undefined ? {} : { startFtp }),
    });
    cancelTimer();
    cancelTimer = deps.later(() => {
      cancelTimer = NO_TIMER;
      if (state.kind === "sending" && state.polls === polls) deps.refresh();
    });
  };

  const nextPoll = (current: Sending): void => {
    if (current.polls < pollBudget(current)) {
      poll(current.weeks, current.scope, current.polls + 1, current.removing, current.startFtp);
      return;
    }
    if (current.removing !== undefined && (latest?.replacing ?? null) !== null) {
      poll(current.weeks, current.scope, current.polls, current.removing, current.startFtp);
      return;
    }
    publish({ kind: "send-failed", scope: current.scope, weeks: current.weeks });
  };

  const observeSending = (read: PlanCalendarRead, current: Sending): void => {
    if (current.removing !== undefined && read.replacing !== null) {
      if (read.replacing.cleanup === "failed") {
        publish({
          kind: "remove-failed",
          scope: current.scope,
          weeks: current.weeks,
          removing: current.removing,
          ...(current.startFtp === undefined ? {} : { startFtp: current.startFtp }),
        });
        return;
      }
      nextPoll(current);
      return;
    }
    const progress = sendingFailures(read, current.weeks);
    if (progress.waiting.length > 0) {
      nextPoll(
        current.removing === undefined
          ? current
          : {
              kind: "sending",
              scope: current.scope,
              weeks: current.weeks,
              polls: 0,
              ...(current.startFtp === undefined ? {} : { startFtp: current.startFtp }),
            },
      );
      return;
    }
    if (progress.failed.length > 0) {
      publish({ kind: "send-failed", scope: current.scope, weeks: current.weeks });
      return;
    }
    publish(APPROVE_SHEET_CLOSED);
  };

  const liveStartFtp = async (planId: string): Promise<PlanCalendarStartFtp | null> => {
    try {
      const result = await deps.readStartFtp(planId);
      return result.status === "start-ftp" ? result.startFtp : null;
    } catch {
      return null;
    }
  };

  const openSheet = (scope: ApprovalScope, trigger: "button" | "auto"): void => {
    reported = false;
    recordUsage({
      name: "weeks_review_opened",
      properties: {
        scope:
          scope.kind === "first-weeks" && latest !== null && replacingOf(latest) !== null
            ? "replacement"
            : scope.kind,
        trigger,
      },
    });
    publish({ kind: "open", scope });
    const planId = latest?.plan?.planId;
    if (scope.kind !== "first-weeks" || planId === undefined || latest?.startFtp == null) return;
    void liveStartFtp(planId).then((startFtp) => {
      if (startFtp === null || state.kind !== "open" || state.scope.kind !== "first-weeks") return;
      publish({ ...state, startFtp });
    });
  };

  const run = async (
    from: Extract<ApproveSheetState, { kind: "open" | "ftp-failed" }>,
    ftp: "set" | "skip",
  ): Promise<void> => {
    const read = latest;
    const plan = read?.plan;
    if (read === null || plan === null || plan === undefined) return;
    const scope = from.scope;
    const removeChanges = from.removeChanges === true;
    const planId = plan.planId;
    const replacing = scope.kind === "first-weeks" ? replacingOf(read) : null;
    const ticked =
      replacing === null || !removeChanges
        ? []
        : replacing.athleteChanges.map((change) => change.tick);
    const removing = replacing === null ? undefined : comingOff(replacing, removeChanges).length;
    const startFtp =
      ftp === "skip" || scope.kind !== "first-weeks"
        ? undefined
        : (from.startFtp ?? read.startFtp ?? undefined);
    const choice: SheetChoice = {
      scope,
      ...(removeChanges ? { removeChanges } : {}),
      ...(startFtp === undefined ? {} : { startFtp }),
    };
    publish(
      startFtp?.kind === "sets"
        ? { ...choice, kind: "setting-ftp", startFtp }
        : { ...choice, kind: "approving" },
    );
    const workoutCount = waitingCount(scope);
    const skipped = ftp === "skip" ? "skipped" : "none";
    let result: PlanCalendarRpcResult;
    try {
      result = await deps.approve({ planId, scope, ticked, ...(ftp === "skip" ? { ftp } : {}) });
    } catch {
      report("failed", workoutCount, skipped);
      publish(from);
      return;
    }
    if (result.status !== "approved") report("failed", workoutCount, skipped);
    if (result.status === "ftp-not-set" && startFtp !== undefined) {
      publish({ ...choice, kind: "ftp-failed", startFtp, cause: result.cause });
      deps.refresh();
      return;
    }
    if (result.status !== "approved") {
      publish({ kind: "refused", scope });
      deps.refresh();
      return;
    }
    const approvedFtp = result.startFtp ?? startFtp;
    const ftpSet = ftp !== "skip" && approvedFtp?.kind === "sets";
    report("approved", workoutCount, ftpSet ? "set" : skipped);
    poll(result.weeks, scope, 0, removing === 0 ? undefined : removing, approvedFtp);
    deps.libraryChanged();
    deps.refresh();
  };

  return {
    pageOpened() {
      dismissed = "no";
      if (
        state.kind === "ftp-failed" &&
        (state.cause === "signed-out" || state.cause === "not-allowed")
      ) {
        const { cause: _cause, ...choice } = state;
        publish({ ...choice, kind: "open" });
      }
    },
    observe(read, refresh) {
      if (refresh === "refreshing") return;
      if (refresh === "failed") {
        if (state.kind === "sending") nextPoll(state);
        return;
      }
      latest = read;
      switch (state.kind) {
        case "closed":
          if (dismissed === "no" && firstApproval(read) !== null) {
            openSheet({ kind: "first-weeks" }, "auto");
          }
          return;
        case "open":
        case "refused":
        case "ftp-failed":
          if (approvalFor(read, state.scope) === null) publish(APPROVE_SHEET_CLOSED);
          return;
        case "approving":
        case "setting-ftp":
          return;
        case "sending":
          observeSending(read, state);
          return;
        case "send-failed": {
          const progress = sendingFailures(read, state.weeks);
          if (progress.waiting.length === 0 && progress.failed.length === 0) {
            publish(APPROVE_SHEET_CLOSED);
          }
          return;
        }
        case "remove-failed":
          if (read.replacing === null)
            poll(state.weeks, state.scope, 0, state.removing, state.startFtp);
          return;
      }
    },
    open(scope) {
      openSheet(scope, "button");
    },
    setRemoveChanges(remove) {
      if (state.kind !== "open") return;
      const { removeChanges: _removeChanges, ...kept } = state;
      publish(remove ? { ...kept, removeChanges: true } : kept);
    },
    async approve() {
      if (state.kind === "open") await run(state, "set");
    },
    notNow() {
      if (state.kind === "approving" || state.kind === "setting-ftp") return;
      if (state.kind === "open" && !reported) report("not-now", waitingCount(state.scope));
      if (
        state.kind === "remove-failed" ||
        (state.kind === "sending" && state.removing !== undefined)
      )
        deps.leftRemoval();
      if (state.kind !== "closed" && state.scope.kind === "first-weeks") dismissed = "first-weeks";
      publish(APPROVE_SHEET_CLOSED);
    },
    async retry() {
      if (state.kind === "ftp-failed") {
        await run(state, "set");
        return;
      }
      if (state.kind !== "send-failed" && state.kind !== "remove-failed") return;
      const failed = state;
      const removing = failed.kind === "remove-failed" ? failed.removing : undefined;
      const startFtp = failed.kind === "remove-failed" ? failed.startFtp : undefined;
      poll(failed.weeks, failed.scope, 0, removing, startFtp);
      try {
        await deps.sendAgain();
      } catch {
        publish(failed);
        return;
      }
      deps.refresh();
    },
    async sendByFeel() {
      if (state.kind === "ftp-failed") await run(state, "skip");
    },
    dispose() {
      disposed = true;
      cancelTimer();
      cancelTimer = NO_TIMER;
    },
  };
}
