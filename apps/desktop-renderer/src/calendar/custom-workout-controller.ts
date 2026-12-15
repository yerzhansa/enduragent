import type {
  CustomWorkout,
  CustomWorkoutsParams,
  CustomWorkoutsResult,
} from "@enduragent/coach-contract";

export type ChangedAction = "keep" | "restore";

export type ChangedStep =
  | { readonly kind: "ask" }
  | { readonly kind: "working"; readonly action: ChangedAction }
  | { readonly kind: "failed"; readonly action: ChangedAction }
  | { readonly kind: "done"; readonly action: ChangedAction; readonly seconds: number };

export type RemoveStep =
  | { readonly kind: "none" }
  | { readonly kind: "asking" }
  | { readonly kind: "removing" }
  | { readonly kind: "failed" };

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

type Act = Exclude<CustomWorkoutsParams["action"], "read">;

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
  const ask = async (eventId: number, action: Act): Promise<CustomWorkoutsResult | null> => {
    try {
      return await deps.call({ action, eventId });
    } catch {
      return null;
    }
  };

  const decideChanged = async (action: ChangedAction): Promise<void> => {
    if (state.kind !== "open" || state.changed.kind === "working" || state.remove.kind !== "none")
      return;
    const { eventId } = state;
    const workout = deps.find(eventId);
    if (workout?.changed == null) return;
    const seconds =
      action === "keep" ? workout.facts.durationSeconds : workout.changed.yours.durationSeconds;
    change(eventId, { changed: { kind: "working", action } });
    const result = await ask(eventId, action);
    if (result?.status === "kept" || result?.status === "restored") {
      change(eventId, { changed: { kind: "done", action, seconds } });
      deps.refresh();
    } else if (result?.status === "refused" && result.reason === "gone") {
      change(eventId, { gone: true, changed: { kind: "ask" } });
    } else {
      change(eventId, { changed: { kind: "failed", action } });
    }
  };

  return {
    open(eventId) {
      if (current(eventId) !== null || customRemoving(state)) return;
      publish({
        kind: "open",
        eventId,
        gone: false,
        changed: { kind: "ask" },
        remove: { kind: "none" },
      });
      const seenSeq = deps.customSeq();
      void ask(eventId, "open").then((result) => {
        if (current(eventId) === null) return;
        if (result?.status === "opened") deps.opened(result.workout, seenSeq);
        if (result?.status === "refused" && result.reason === "gone")
          change(eventId, { gone: true });
      });
    },
    close() {
      if (customRemoving(state)) return;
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
      change(eventId, { remove: { kind: "removing" } });
      void ask(eventId, "remove").then((result) => {
        if (
          result?.status === "removed" ||
          (result?.status === "refused" && result.reason === "gone")
        ) {
          if (current(eventId) !== null) publish(CUSTOM_SHEET_CLOSED);
          deps.refresh();
          return;
        }
        change(eventId, { remove: { kind: "failed" } });
      });
    },
    askCoach(draft) {
      if (state.kind !== "open" || customRemoving(state)) return;
      publish(CUSTOM_SHEET_CLOSED);
      deps.askInChat(draft);
    },
  };
}
