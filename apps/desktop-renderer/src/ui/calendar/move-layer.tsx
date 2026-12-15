import { useEffect, useRef, type ReactElement } from "react";
import { dropDayFrom, movePreview } from "../../calendar/move";
import type { MoveDialogState } from "../../calendar/move-controller";
import { rangeDates, type CalendarRange, type PlanCalendarRead } from "../../calendar/grid";
import type { CalendarActions } from "../../state/calendar-slice";
import { useEnduragentStore } from "../../state/store";
import type { CalendarMoving } from "./CalendarGrid";
import { MoveDialog } from "./MoveDialog";

export interface MovePaging {
  takePaged(): boolean;
  retry(): boolean;
  athleteNavigates(): void;
}

export function useMovePaging(
  range: CalendarRange | null,
  move: MoveDialogState,
  calendar: CalendarActions | null,
): MovePaging {
  const paged = useRef(false);
  const handled = useRef<number | null>(null);
  const pending = useRef<number | null>(null);
  const shown = useRef(range);
  const target = move.kind === "closed" ? null : move.toDateKey;
  useEffect(() => {
    const moved = shown.current !== range;
    shown.current = range;
    if (target === null || range === null) {
      paged.current = false;
      handled.current = null;
      pending.current = null;
      return;
    }
    const landed = moved && pending.current !== null && inRange(range, pending.current);
    if (moved) pending.current = null;
    if (handled.current === target && !landed) return;
    handled.current = target;
    if (inRange(range, target)) return;
    paged.current = true;
    pending.current = target;
    calendar?.showWeekOf(target);
  }, [target, range, calendar]);
  return {
    takePaged() {
      const was = paged.current;
      paged.current = false;
      return was;
    },
    retry() {
      if (pending.current === null || target === null) return false;
      pending.current = target;
      calendar?.showWeekOf(target);
      return true;
    },
    athleteNavigates() {
      pending.current = null;
    },
  };
}

export function MoveLayer(props: {
  readonly read: PlanCalendarRead;
  readonly takePaged: () => boolean;
  readonly onPageBack: (workoutId: string, dateKey: number) => void;
}): ReactElement | null {
  const state = useEnduragentStore((store) => store.calendarMove);
  const actions = useEnduragentStore((store) => store.calendarMoveActions);
  const preview =
    state.kind === "closed"
      ? null
      : movePreview(props.read, state.workoutId, state.toDateKey, state.swap);
  useEffect(() => {
    if (state.kind !== "closed" && state.kind !== "moving" && preview === null) actions?.cancel();
  }, [state.kind, preview, actions]);
  if (state.kind === "closed" || preview === null) return null;
  return (
    <MoveDialog
      state={state}
      preview={preview}
      revision={props.read}
      earlier={dropDayFrom(props.read, preview.workout, state.toDateKey, -1)}
      later={dropDayFrom(props.read, preview.workout, state.toDateKey, 1)}
      onDay={(toDateKey) =>
        actions?.request(
          state.planId,
          state.workoutId,
          toDateKey,
          movePreview(props.read, state.workoutId, toDateKey, true)?.canSwap === true,
        )
      }
      onSwap={(swap) => actions?.setSwap(swap)}
      onMove={() => actions?.confirm(preview.canSwap)}
      onCancel={() => {
        if (state.kind === "moving") return;
        const pageBack = props.takePaged();
        actions?.cancel();
        if (pageBack) props.onPageBack(preview.workout.id, preview.workout.dateKey);
      }}
    />
  );
}

function inRange(range: CalendarRange, dateKey: number): boolean {
  const { startDateKey, endDateKey } = rangeDates(range);
  return dateKey >= startDateKey && dateKey <= endDateKey;
}

export function movingView(read: PlanCalendarRead, move: MoveDialogState): CalendarMoving | null {
  if (move.kind === "closed") return null;
  const preview = movePreview(read, move.workoutId, move.toDateKey, move.swap);
  return {
    workoutId: move.workoutId,
    toDateKey: move.toDateKey,
    fromDateKey: preview?.workout.dateKey ?? move.toDateKey,
    swapIds:
      preview !== null && move.swap && preview.canSwap
        ? preview.clash.map((workout) => workout.id)
        : [],
    landed: false,
  };
}

export function useLandingMove(
  read: PlanCalendarRead | null,
  move: MoveDialogState,
): CalendarMoving | null {
  const saving = useRef<{ readonly read: PlanCalendarRead; readonly view: CalendarMoving } | null>(
    null,
  );
  useEffect(() => {
    if (move.kind === "moving" && read !== null) {
      const view = movingView(read, move);
      saving.current = view === null ? null : { read, view: { ...view, landed: true } };
      return;
    }
    if (move.kind !== "closed" || saving.current?.read !== read) saving.current = null;
  });
  const landing = saving.current;
  return move.kind === "closed" && landing !== null && landing.read === read ? landing.view : null;
}
