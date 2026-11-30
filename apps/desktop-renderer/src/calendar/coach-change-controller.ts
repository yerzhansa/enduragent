import type {
  ListPlansResult,
  PlanCalendarRpcParams,
  PlanCalendarRpcResult,
} from "@enduragent/coach-contract";
import { planChangeApplyRejectionCopy } from "../chat/controller-helpers";
import type { PlanChangeSurfaceState } from "../state/chat-slice";

type ApproveRequest = Extract<PlanCalendarRpcParams, { action: "approve-change" }>;

export type CoachChangeChoice = ApproveRequest["choice"];

const APPLIED_NOTICE = "Change applied locally. Training now matches the confirmed preview.";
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

  const settle = async (request: ApproveRequest): Promise<string> => {
    try {
      const result = await deps.call(request);
      if (result.status === "change-approved") {
        deps.calendarChanged();
        return APPLIED_NOTICE;
      }
      if (result.status === "change-updated") return UPDATED_NOTICE;
      return planChangeApplyRejectionCopy(result.status === "refused" ? result.reason : "");
    } catch {
      return UNCONFIRMED_NOTICE;
    }
  };

  return {
    async approve(choice) {
      const library = deps.readLibrary();
      const active = library?.active;
      const pending = library?.changes.find((change) => change.status === "pending");
      if (deps.readSurface().busy || active == null || pending === undefined) return;
      patch({ busy: true, error: null, notice: null });
      const notice = await settle({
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
        notice === APPLIED_NOTICE
          ? { notice, textRouting: false, focusRequest: { target: "change", revision: focus + 1 } }
          : { notice },
      );
      await deps.libraryChanged();
      patch({ busy: false });
    },
  };
}
