import type { PlanCalendarStartFtp } from "@enduragent/coach-contract";
import {
  approvalFor,
  approvedWeeks,
  replacingOf,
  sendingFailures,
  type PendingApproval,
} from "../../calendar/approval";
import type { ApproveSheetState } from "../../calendar/approve-controller";
import type { PlanCalendarRead } from "../../calendar/grid";
import type { ApproveSheetPhase, ApproveSheetReplace } from "./ApproveSheet";

export interface SheetView {
  readonly pending: PendingApproval;
  readonly phase: ApproveSheetPhase;
  readonly replace: ApproveSheetReplace | null;
  readonly startFtp?: PlanCalendarStartFtp | null;
}

export function sheetView(read: PlanCalendarRead, sheet: ApproveSheetState): SheetView | null {
  switch (sheet.kind) {
    case "closed":
      return null;
    case "open":
    case "approving":
    case "setting-ftp":
    case "ftp-failed":
    case "refused": {
      const pending = approvalFor(read, sheet.scope);
      const replacing = sheet.scope.kind === "first-weeks" ? replacingOf(read) : null;
      const removeChanges = sheet.kind !== "refused" && sheet.removeChanges === true;
      const startFtp = sheet.kind === "refused" ? null : (sheet.startFtp ?? null);
      return pending === null
        ? null
        : {
            pending,
            phase:
              sheet.kind === "ftp-failed"
                ? { kind: "ftp-failed", cause: sheet.cause }
                : { kind: sheet.kind },
            replace: replacing === null ? null : { replacing, removeChanges },
            startFtp: startFtp ?? (sheet.scope.kind === "first-weeks" ? read.startFtp : null),
          };
    }
    case "sending":
    case "remove-failed":
    case "send-failed": {
      const pending = approvedWeeks(read, sheet.scope, sheet.weeks);
      if (pending === null) return null;
      const replacing = read.replacing;
      if (sheet.kind !== "send-failed" && sheet.removing !== undefined && replacing !== null) {
        const replace = { replacing, removeChanges: false };
        if (sheet.kind === "remove-failed") {
          const left = replacing.removes;
          return {
            pending,
            replace,
            phase: {
              kind: "remove-failed",
              done: Math.max(0, sheet.removing - left.length),
              total: sheet.removing,
              left,
            },
            startFtp: sheet.startFtp ?? null,
          };
        }
        return {
          pending,
          replace,
          phase: {
            kind: replacing.removes.length > 0 ? "removing" : "checking",
            count: sheet.removing,
          },
          startFtp: sheet.startFtp ?? null,
        };
      }
      if (sheet.kind !== "send-failed")
        return {
          pending,
          phase: { kind: "sending" },
          replace: null,
          startFtp: sheet.kind === "sending" ? (sheet.startFtp ?? null) : null,
        };
      const progress = sendingFailures(read, sheet.weeks);
      return {
        pending,
        replace: null,
        phase: {
          kind: "send-failed",
          sent: progress.sent,
          failed: [...progress.failed, ...progress.waiting].sort(
            (left, right) => left.dateKey - right.dateKey,
          ),
        },
      };
    }
  }
}

const NOTHING_HIGHLIGHTED: ReadonlySet<string> = new Set();

export function beingApproved(
  read: PlanCalendarRead,
  sheet: ApproveSheetState,
): ReadonlySet<string> {
  if (sheet.kind !== "open" && sheet.kind !== "approving" && sheet.kind !== "setting-ftp")
    return NOTHING_HIGHLIGHTED;
  const pending = approvalFor(read, sheet.scope);
  if (pending === null) return NOTHING_HIGHLIGHTED;
  return new Set(pending.weeks.flatMap((entry) => entry.workouts.map((workout) => workout.id)));
}
