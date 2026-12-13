import type {
  ListPlansResult,
  PlanChangeIntervals,
  PlanChangePendingCheck,
} from "@enduragent/coach-contract";
import { mainChatPendingChange } from "../calendar/life-happened";

export const PLAN_CHANGES_PAUSED_NOTICE =
  "Plan Changes are paused because synchronized training is older than 24 hours. Refresh the connection, then request a fresh preview.";
export const PLAN_CHANGES_RESUMED_NOTICE =
  "Sources are available again. Request a fresh preview before applying.";

export interface PlanChangeSurfaceState {
  readonly pendingCheck?: PlanChangePendingCheck | null;
  readonly checkEditing?: boolean;
  readonly open: boolean;
  readonly textRouting: boolean;
  readonly planId: string | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly notice: string | null;
  readonly focusRequest: {
    readonly target: "preview" | "change" | "check";
    readonly revision: number;
  } | null;
}

export const EMPTY_PLAN_CHANGE_SURFACE: PlanChangeSurfaceState = Object.freeze({
  open: false,
  textRouting: false,
  planId: null,
  busy: false,
  error: null,
  notice: null,
  focusRequest: null,
});

export function planChangePendingCheck(
  surface: PlanChangeSurfaceState,
  library: ListPlansResult | null,
): PlanChangePendingCheck | null {
  return surface.pendingCheck === undefined
    ? (library?.pendingChangeCheck ?? null)
    : surface.pendingCheck;
}

export function planChangePendingInLibrary(library: ListPlansResult | null): boolean {
  return library?.changes.some(mainChatPendingChange) ?? false;
}

export function planChangeApplyRejectionCopy(reason: string): string {
  if (reason === "day-changed") {
    return "The day changed while this choice was open. Request a fresh choice for today; no date was assigned.";
  }
  if (reason === "not-eligible") return "This Workout is no longer eligible.";
  if (reason === "event-source-changed") {
    return "The synchronized event changed. Request a fresh preview before applying.";
  }
  if (reason === "race-window") {
    return "Only training reductions are allowed in the current race window. This Change was not applied.";
  }
  if (reason === "ftp-sources-changed") {
    return "The FTP sources changed. Request a fresh preview before applying this correction.";
  }
  if (reason === "stale-version") {
    return "This preview is stale because the Plan or its sources changed. Request a fresh preview; no training changed.";
  }
  if (reason === "not-pending") {
    return "This preview is no longer pending. Training is unchanged.";
  }
  return "This Change could not be applied. Training and the pending preview are unchanged.";
}

export function planChangeAppliedCopy(intervals: PlanChangeIntervals): string {
  switch (intervals) {
    case "written":
      return "Change applied. intervals.icu has it now.";
    case "written-later-weeks":
      return "Change applied. intervals.icu has it for the weeks already sent; later weeks get it when they go out.";
    case "later-weeks":
      return "Change applied to your Plan. It goes to intervals.icu when its Training Week goes out.";
    case "waiting":
      return "Change applied to your Plan. It is not on intervals.icu yet.";
    case "not-connected":
      return "Change applied to your Plan. intervals.icu is not connected, so nothing was sent.";
    case "unchanged":
      return "Change applied to your Plan. Nothing on intervals.icu changed.";
  }
}
