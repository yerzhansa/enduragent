import { PLAN_WORKOUT_NOTE_MAX, type PlanCalendarRpcResult } from "@enduragent/coach-contract";
import { recordUsage } from "../usage-events/record";
import type { PlanCalendarRead } from "./grid";

export type WorkoutNoteStatus = "idle" | "saving" | "saved" | "failed";

export type WorkoutNoteState =
  | { readonly kind: "none" }
  | {
      readonly kind: "editing";
      readonly planId: string;
      readonly workoutId: string;
      readonly text: string;
      readonly status: WorkoutNoteStatus;
    };

export const WORKOUT_NOTE_NONE: WorkoutNoteState = Object.freeze({ kind: "none" });

export const WORKOUT_NOTE_SAVE_DELAY_MS = 1_000;

export type WorkoutNoteSaved = Extract<PlanCalendarRpcResult, { readonly status: "workout-note" }>;

export function withWorkoutNote(read: PlanCalendarRead, saved: WorkoutNoteSaved): PlanCalendarRead {
  if (read.plan === null) return read;
  return {
    ...read,
    plan: {
      ...read.plan,
      workouts: read.plan.workouts.map((workout) =>
        workout.id === saved.planWorkoutId
          ? { ...workout, note: saved.note, noteEditable: saved.noteEditable }
          : workout,
      ),
    },
  };
}

export interface WorkoutNoteController {
  type(planId: string, workoutId: string, text: string): void;
  blur(): void;
  retry(): void;
  sheetOpen(workoutId: string | null): void;
  flush(): void;
  dispose(): void;
}

interface Session {
  readonly planId: string;
  readonly workoutId: string;
  text: string;
  status: WorkoutNoteStatus;
  dirty: boolean;
  saving: boolean;
  reported: boolean;
  cancel: (() => void) | null;
}

export function createWorkoutNoteController(deps: {
  save(request: {
    readonly planId: string;
    readonly planWorkoutId: string;
    readonly note: string;
  }): Promise<PlanCalendarRpcResult>;
  saved(saved: WorkoutNoteSaved): void;
  refresh(): void;
  later(run: () => void): () => void;
  publish(state: WorkoutNoteState): void;
}): WorkoutNoteController {
  let current: Session | null = null;
  let disposed = false;
  const live = new Map<string, Session>();
  const forget = (session: Session): void => {
    if (session !== current && !session.dirty && !session.saving) live.delete(session.workoutId);
  };
  const publish = (): void => {
    deps.publish(
      current === null
        ? WORKOUT_NOTE_NONE
        : {
            kind: "editing",
            planId: current.planId,
            workoutId: current.workoutId,
            text: current.text,
            status: current.status,
          },
    );
  };
  const show = (session: Session, status: WorkoutNoteStatus): void => {
    session.status = status;
    if (session === current) publish();
  };
  const settle = (session: Session, sent: string, result: PlanCalendarRpcResult | null): void => {
    session.saving = false;
    if (disposed) return;
    if (result?.status === "refused") {
      session.dirty = false;
      if (session === current) {
        current = null;
        publish();
      }
      forget(session);
      deps.refresh();
      return;
    }
    const saved = result?.status === "workout-note";
    if (saved) {
      if (!session.reported) recordUsage({ name: "note_saved", properties: { on: "workout" } });
      session.reported = true;
      deps.saved(result);
    }
    if (session.text !== sent) {
      if (session.cancel === null) void save(session);
      return;
    }
    session.dirty = !saved;
    show(session, saved ? "saved" : "failed");
    forget(session);
  };
  const send = async (session: Session): Promise<void> => {
    const sent = session.text;
    session.saving = true;
    show(session, "saving");
    let result: PlanCalendarRpcResult | null = null;
    try {
      result = await deps.save({
        planId: session.planId,
        planWorkoutId: session.workoutId,
        note: sent,
      });
    } catch {
      result = null;
    }
    settle(session, sent, result);
  };
  const save = async (session: Session): Promise<void> => {
    session.cancel?.();
    session.cancel = null;
    if (!session.dirty || session.saving) return;
    await send(session);
  };
  const leave = (): void => {
    const session = current;
    if (session === null) return;
    current = null;
    publish();
    void save(session);
    forget(session);
  };
  return {
    type(planId, workoutId, text) {
      if (current !== null && current.workoutId !== workoutId) leave();
      const session: Session = current ??
        live.get(workoutId) ?? {
          planId,
          workoutId,
          text: "",
          status: "idle",
          dirty: false,
          saving: false,
          reported: false,
          cancel: null,
        };
      current = session;
      live.set(workoutId, session);
      session.text = text.slice(0, PLAN_WORKOUT_NOTE_MAX);
      session.dirty = true;
      if (session.status !== "failed") session.status = "idle";
      session.cancel?.();
      session.cancel = deps.later(() => {
        session.cancel = null;
        void save(session);
      });
      publish();
    },
    blur() {
      if (current !== null) void save(current);
    },
    retry() {
      if (current !== null) void save(current);
    },
    sheetOpen(workoutId) {
      if (current !== null && current.workoutId !== workoutId) leave();
      const reopened = workoutId === null ? undefined : live.get(workoutId);
      if (current === null && reopened !== undefined) {
        current = reopened;
        publish();
      }
    },
    flush() {
      for (const session of live.values()) {
        session.cancel?.();
        session.cancel = null;
        if (session.dirty) void send(session);
      }
    },
    dispose() {
      disposed = true;
      for (const session of live.values()) {
        session.cancel?.();
        session.cancel = null;
      }
      live.clear();
      current = null;
    },
  };
}
