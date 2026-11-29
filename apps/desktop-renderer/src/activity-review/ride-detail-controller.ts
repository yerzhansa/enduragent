import type { PlanCalendarRidePlanDetail, PlanCalendarRpcResult } from "@enduragent/coach-contract";

export type RideDetailState =
  | { readonly kind: "none" }
  | { readonly kind: "loading"; readonly activityId: string }
  | { readonly kind: "unavailable"; readonly activityId: string }
  | {
      readonly kind: "ready";
      readonly activityId: string;
      readonly detail: PlanCalendarRidePlanDetail;
      readonly waitedForLaps: boolean;
    };

export const RIDE_DETAIL_NONE: RideDetailState = Object.freeze({ kind: "none" });

export type ShownRideDetail = Extract<RideDetailState, { kind: "ready" }>;

export function shownRideDetail(
  state: RideDetailState,
  activityId: string,
): ShownRideDetail | null {
  return state.kind === "ready" && state.activityId === activityId ? state : null;
}

export const LAP_READ_FAILED_POLLS = 20;

export interface RideDetailController {
  show(activityId: string | null): Promise<void>;
  reopen(): Promise<void>;
  refresh(): Promise<void>;
  dispose(): void;
}

export interface RideDetailControllerDeps {
  read(request: {
    readonly activityId: string;
    readonly open: boolean;
  }): Promise<PlanCalendarRpcResult>;
  later(run: () => void): () => void;
  publish(state: RideDetailState): void;
}

const NO_TIMER = (): void => undefined;

export function readingLaps(detail: PlanCalendarRidePlanDetail): boolean {
  return (
    detail.kind === "steps" &&
    detail.alignedBy.kind === "time" &&
    detail.alignedBy.reason === "reading"
  );
}

function readFailed(detail: PlanCalendarRidePlanDetail): PlanCalendarRidePlanDetail {
  return detail.kind === "steps" && detail.alignedBy.kind === "time"
    ? { ...detail, alignedBy: { ...detail.alignedBy, reason: "failed" } }
    : detail;
}

async function settle(call: () => Promise<PlanCalendarRpcResult>) {
  try {
    return await call();
  } catch {
    return null;
  }
}

export function createRideDetailController(deps: RideDetailControllerDeps): RideDetailController {
  let state: RideDetailState = RIDE_DETAIL_NONE;
  let generation = 0;
  let cancelPoll: () => void = NO_TIMER;
  let failedPolls = 0;
  let waitedForLaps = false;
  let disposed = false;

  const publish = (next: RideDetailState): void => {
    if (disposed) return;
    state = next;
    deps.publish(next);
  };

  const stopPolling = (): void => {
    cancelPoll();
    cancelPoll = NO_TIMER;
  };

  const read = async (activityId: string, open: boolean, mine: number): Promise<void> => {
    const result = await settle(() => deps.read({ activityId, open }));
    if (disposed || mine !== generation) return;
    if (result?.status === "ride-plan-detail" && result.activityId === activityId) {
      failedPolls = 0;
      waitedForLaps ||= readingLaps(result.detail);
      publish({ kind: "ready", activityId, detail: result.detail, waitedForLaps });
    } else if (state.kind !== "ready" || state.activityId !== activityId) {
      publish({ kind: "unavailable", activityId });
    } else if (readingLaps(state.detail)) {
      failedPolls += 1;
    }
    if (state.kind !== "ready" || !readingLaps(state.detail)) return;
    if (failedPolls >= LAP_READ_FAILED_POLLS) {
      publish({ ...state, detail: readFailed(state.detail) });
      return;
    }
    cancelPoll = deps.later(() => {
      cancelPoll = NO_TIMER;
      void read(activityId, false, mine);
    });
  };

  const again = async (activityId: string, open: boolean): Promise<void> => {
    generation += 1;
    stopPolling();
    await read(activityId, open, generation);
  };

  return {
    async show(activityId) {
      generation += 1;
      failedPolls = 0;
      waitedForLaps = false;
      stopPolling();
      if (activityId === null) {
        publish(RIDE_DETAIL_NONE);
        return;
      }
      publish({ kind: "loading", activityId });
      await read(activityId, true, generation);
    },
    async reopen() {
      if (state.kind === "none") return;
      failedPolls = 0;
      waitedForLaps = false;
      await again(state.activityId, true);
    },
    async refresh() {
      if (state.kind !== "ready" && state.kind !== "unavailable") return;
      await again(state.activityId, false);
    },
    dispose() {
      disposed = true;
      generation += 1;
      stopPolling();
    },
  };
}
