import type {
  ListPlansResult,
  PlanCalendarRpcParams,
  PlanCalendarRpcResult,
} from "@enduragent/coach-contract";
import { planChangeAppliedCopy, planChangeApplyRejectionCopy } from "../chat/controller-helpers";
import type { PlanChangeSurfaceState } from "../state/chat-slice";

type ApproveRequest = Extract<PlanCalendarRpcParams, { action: "approve-change" }>;

export type CoachChangeChoice = ApproveRequest["choice"];

const UPDATED_NOTICE = "This Change was updated. Look at it again before you approve it.";
const UNCONFIRMED_NOTICE =
  "The Change result could not be confirmed. The Plan library will show the current state after refresh.";

export interface CoachChangeController {
  approve(choice: CoachChangeChoice): Promise<void>;
}

export function createCoachChangeController(deps: {
  call(request: ApproveRequest): Promise<PlanCalendarRpcResult>;
  readLibrary(): ListPlansResult | null;
  readSurface(): PlanChangeSurfaceState;
  publish(next: PlanChangeSurfaceState): void;
  libraryChanged(): Promise<void>;
  calendarChanged(): void;
}): CoachChangeController {
  const patch = (next: Partial<PlanChangeSurfaceState>): void =>
    deps.publish({ ...deps.readSurface(), ...next });

  const settle = async (
    request: ApproveRequest,
  ): Promise<{ readonly notice: string; readonly approved: boolean }> => {
    try {
      const result = await deps.call(request);
      if (result.status === "change-approved") {
        deps.calendarChanged();
        return { notice: planChangeAppliedCopy(result.intervals), approved: true };
      }
      if (result.status === "change-updated") return { notice: UPDATED_NOTICE, approved: false };
      const reason = result.status === "refused" ? result.reason : "";
      return { notice: planChangeApplyRejectionCopy(reason), approved: false };
    } catch {
      return { notice: UNCONFIRMED_NOTICE, approved: false };
    }
  };

  return {
    async approve(choice) {
      const library = deps.readLibrary();
      const active = library?.active;
      const pending = library?.changes.find((change) => change.status === "pending");
      if (deps.readSurface().busy || active == null || pending === undefined) return;
      patch({ busy: true, error: null, notice: null });
      const { notice, approved } = await settle({
        action: "approve-change",
        planId: active.planId,
        changeId: pending.changeId,
        expectedVersion: active.version,
        choice,
        shown: pending.diff.flatMap(({ keptEdit }) =>
          keptEdit === undefined
            ? []
            : [{ planWorkoutId: keptEdit.planWorkoutId, basis: keptEdit.basis }],
        ),
      });
      const focus = deps.readSurface().focusRequest?.revision ?? 0;
      patch(
        approved
          ? { notice, textRouting: false, focusRequest: { target: "change", revision: focus + 1 } }
          : { notice },
      );
      await deps.libraryChanged();
      patch({ busy: false });
    },
  };
}
