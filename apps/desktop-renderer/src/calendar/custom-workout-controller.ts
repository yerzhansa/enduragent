import type {
  CustomWorkout,
  CustomWorkoutsParams,
  CustomWorkoutsResult,
} from "@enduragent/coach-contract";
import { recordUsage } from "../usage-events/record";

export type ChangedAction = "keep" | "restore";

export type ChangedStep =
  | { readonly kind: "ask" }
  | { readonly kind: "working"; readonly action: ChangedAction; readonly workout: CustomWorkout }
  | { readonly kind: "failed"; readonly action: ChangedAction; readonly workout: CustomWorkout }
  | { readonly kind: "outdated"; readonly action: ChangedAction; readonly workout: CustomWorkout }
  | { readonly kind: "done"; readonly action: ChangedAction; readonly workout: CustomWorkout };

export type RemoveStep =
  | { readonly kind: "none" }
  | { readonly kind: "asking" }
  | { readonly kind: "removing"; readonly workout: CustomWorkout }
  | { readonly kind: "failed"; readonly workout: CustomWorkout };

export type CustomSheetState =
  | { readonly kind: "closed" }
  | {
      readonly kind: "open";
      readonly eventId: number;
      readonly gone: boolean;
      readonly changed: ChangedStep;
      readonly remove: RemoveStep;
    };

export const CUSTOM_SHEET_CLOSED: CustomSheetState = Object.freeze({ kind: "closed" });

export function customRemoving(state: CustomSheetState): boolean {
  return state.kind === "open" && state.remove.kind === "removing";
}

export function customBusy(state: CustomSheetState): boolean {
  return customRemoving(state) || (state.kind === "open" && state.changed.kind === "working");
}

export function heldWorkout(state: CustomSheetState): CustomWorkout | undefined {
  if (state.kind !== "open") return undefined;
  const { remove, changed } = state;
  if (remove.kind === "removing" || remove.kind === "failed") return remove.workout;
  return changed.kind === "ask" || changed.kind === "done" ? undefined : changed.workout;
}

export function sheetWorkout(state: CustomSheetState): CustomWorkout | undefined {
  const held = heldWorkout(state);
  if (held !== undefined || state.kind !== "open") return held;
  return state.changed.kind === "done" ? state.changed.workout : undefined;
}

export interface CustomWorkoutController {
  open(eventId: number): void;
  close(): void;
  keep(): void;
  restore(): void;
  startRemove(): void;
  cancelRemove(): void;
  confirmRemove(): void;
  askCoach(draft: string): void;
}

type Act = Exclude<CustomWorkoutsParams, { action: "read" }>;

export function createCustomWorkoutController(deps: {
  call(request: CustomWorkoutsParams): Promise<CustomWorkoutsResult>;
  find(eventId: number): CustomWorkout | undefined;
  customSeq(): number;
  opened(workout: CustomWorkout, seenSeq: number): void;
  refresh(): void;
  askInChat(draft: string): void;
  publish(state: CustomSheetState): void;
}): CustomWorkoutController {
  let state: CustomSheetState = CUSTOM_SHEET_CLOSED;
  const publish = (next: CustomSheetState): void => {
    state = next;
    deps.publish(next);
  };
  const current = (eventId: number) =>
    state.kind === "open" && state.eventId === eventId ? state : null;
  const change = (eventId: number, edit: Partial<Extract<CustomSheetState, { kind: "open" }>>) => {
    const open = current(eventId);
    if (open !== null) publish({ ...open, ...edit });
  };
  const ask = async (request: Act): Promise<CustomWorkoutsResult | null> => {
    try {
      return await deps.call(request);
    } catch {
      return null;
    }
  };

  const decideChanged = async (action: ChangedAction): Promise<void> => {
    if (state.kind !== "open" || state.changed.kind === "working" || state.remove.kind !== "none")
      return;
    const { eventId } = state;
    const workout = deps.find(eventId) ?? sheetWorkout(state);
    if (workout?.changed == null) return;
    const seenSeq = deps.customSeq();
    change(eventId, { changed: { kind: "working", action, workout } });
    const result = await ask({ action, eventId, seen: workout.changed.seen });
    if (result?.status === "kept" || result?.status === "restored") {
      change(eventId, { changed: { kind: "done", action, workout: result.workout } });
      deps.refresh();
    } else if (result?.status === "changed") {
      deps.opened(result.workout, seenSeq);
      change(eventId, { changed: { kind: "outdated", action, workout: result.workout } });
      deps.refresh();
    } else if (result?.status === "refused" && result.reason === "gone") {
      change(eventId, { gone: true, changed: { kind: "outdated", action, workout } });
      deps.refresh();
    } else {
      change(eventId, { changed: { kind: "failed", action, workout } });
    }
  };

  return {
    open(eventId) {
      if (current(eventId) !== null || customBusy(state)) return;
      publish({
        kind: "open",
        eventId,
        gone: false,
        changed: { kind: "ask" },
        remove: { kind: "none" },
      });
      const seenSeq = deps.customSeq();
      void ask({ action: "open", eventId }).then((result) => {
        if (current(eventId) === null) return;
        if (result?.status === "opened") deps.opened(result.workout, seenSeq);
        if (result?.status === "refused" && result.reason === "gone")
          change(eventId, { gone: true });
      });
    },
    close() {
      if (customBusy(state)) return;
      if (state.kind !== "closed") publish(CUSTOM_SHEET_CLOSED);
    },
    keep: () => void decideChanged("keep"),
    restore: () => void decideChanged("restore"),
    startRemove() {
      if (state.kind !== "open" || state.remove.kind !== "none") return;
      if (state.changed.kind === "working") return;
      publish({ ...state, remove: { kind: "asking" } });
    },
    cancelRemove() {
      if (state.kind !== "open" || customRemoving(state)) return;
      publish({ ...state, remove: { kind: "none" } });
    },
    confirmRemove() {
      if (state.kind !== "open") return;
      if (state.remove.kind !== "asking" && state.remove.kind !== "failed") return;
      const { eventId } = state;
      const workout = deps.find(eventId) ?? sheetWorkout(state);
      if (workout === undefined) return;
      change(eventId, { remove: { kind: "removing", workout } });
      void ask({ action: "remove", eventId }).then((result) => {
        if (
          result?.status === "removed" ||
          (result?.status === "refused" && result.reason === "gone")
        ) {
          if (current(eventId) !== null) publish(CUSTOM_SHEET_CLOSED);
          deps.refresh();
          return;
        }
        change(eventId, { remove: { kind: "failed", workout } });
      });
    },
    askCoach(draft) {
      if (state.kind !== "open" || customBusy(state)) return;
      publish(CUSTOM_SHEET_CLOSED);
      recordUsage({ name: "ask_coach_opened", properties: { from: "custom-workout" } });
      deps.askInChat(draft);
    },
  };
}
