import type {
  PlanCalendarRideIntervals,
  PlanCalendarRideLaps,
  PlanCalendarRpcResult,
} from "@enduragent/coach-contract";

export type RideRowsState =
  | { readonly kind: "none" }
  | { readonly kind: "loading"; readonly activityId: string }
  | {
      readonly kind: "ready";
      readonly activityId: string;
      readonly laps: PlanCalendarRideLaps;
      readonly intervals: PlanCalendarRideIntervals;
      readonly retrying: boolean;
    };

export const RIDE_ROWS_NONE: RideRowsState = Object.freeze({ kind: "none" });

export type ShownRideRows = Exclude<RideRowsState, { kind: "none" }>;

export function shownRideRows(state: RideRowsState, activityId: string): ShownRideRows | null {
  return state.kind !== "none" && state.activityId === activityId ? state : null;
}

export interface RideRowsController {
  show(activityId: string | null): Promise<void>;
  refresh(): Promise<void>;
  retry(): Promise<void>;
  dispose(): void;
}

export interface RideRowsControllerDeps {
  read(activityId: string): Promise<PlanCalendarRpcResult>;
  publish(state: RideRowsState): void;
}

const NOT_READ = { kind: "none", reason: "not-read" } as const;

export function createRideRowsController(deps: RideRowsControllerDeps): RideRowsController {
  let state: RideRowsState = RIDE_ROWS_NONE;
  let generation = 0;
  let disposed = false;

  const publish = (next: RideRowsState): void => {
    if (disposed) return;
    state = next;
    deps.publish(next);
  };

  const read = async (activityId: string): Promise<void> => {
    generation += 1;
    const mine = generation;
    let result: PlanCalendarRpcResult | null;
    try {
      result = await deps.read(activityId);
    } catch {
      result = null;
    }
    if (disposed || mine !== generation) return;
    if (result?.status === "ride-rows" && result.activityId === activityId) {
      publish({
        kind: "ready",
        activityId,
        laps: result.laps,
        intervals: result.intervals,
        retrying: false,
      });
      return;
    }
    publish(
      state.kind === "ready" && state.activityId === activityId
        ? { ...state, retrying: false }
        : { kind: "ready", activityId, laps: NOT_READ, intervals: NOT_READ, retrying: false },
    );
  };

  return {
    async show(activityId) {
      if (activityId === null) {
        generation += 1;
        publish(RIDE_ROWS_NONE);
        return;
      }
      publish({ kind: "loading", activityId });
      await read(activityId);
    },
    async refresh() {
      if (state.kind === "none") return;
      await read(state.activityId);
    },
    async retry() {
      if (state.kind !== "ready" || state.retrying) return;
      publish({ ...state, retrying: true });
      await read(state.activityId);
    },
    dispose() {
      disposed = true;
      generation += 1;
    },
  };
}
