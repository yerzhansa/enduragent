import type {
  CustomWorkout,
  CustomWorkoutsResult,
  PlanCalendarRpcResult,
} from "@enduragent/coach-contract";
import type { FirstDayOfWeek } from "./dates";
import {
  defaultRange,
  rangeDates,
  shiftRange,
  type CalendarRange,
  type CustomWorkoutsShown,
  type PlanCalendarRead,
} from "./grid";

export type CalendarRefresh = "idle" | "refreshing" | "failed";

export type CalendarViewState =
  | { readonly kind: "loading"; readonly range: CalendarRange | null }
  | {
      readonly kind: "ready";
      readonly read: PlanCalendarRead;
      readonly custom?: CustomWorkoutsShown;
      readonly range: CalendarRange;
      readonly refresh: CalendarRefresh;
    }
  | { readonly kind: "unavailable"; readonly range: CalendarRange | null };

function isoDay(dateKey: number): string {
  const text = String(dateKey);
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
}

function sameRange(left: CalendarRange, right: CalendarRange): boolean {
  return left.firstRowStart === right.firstRowStart && left.rowCount === right.rowCount;
}

function customShown(result: CustomWorkoutsResult): CustomWorkoutsShown {
  if (result.status === "read") return { kind: "read", workouts: result.workouts };
  if (result.status === "refused" && result.reason === "not-connected")
    return { kind: "read", workouts: [] };
  return { kind: "failed", workouts: [] };
}

export const CALENDAR_START: CalendarViewState = Object.freeze({ kind: "loading", range: null });

export interface CalendarController {
  open(): Promise<void>;
  refresh(): Promise<void>;
  refreshAfterSync(): Promise<void>;
  previous(): Promise<void>;
  next(): Promise<void>;
  today(): Promise<void>;
  showWeekOf(dateKey: number): Promise<void>;
  update(edit: (read: PlanCalendarRead) => PlanCalendarRead): void;
  /** Counts the custom workout lists that a read published. */
  customSeq(): number;
  /** Shows a workout's open reply, unless a newer list came after `seenSeq`. */
  opened(workout: CustomWorkout, seenSeq: number): void;
}

export interface CalendarReadRequest {
  readonly startDateKey: number;
  readonly endDateKey: number;
  readonly afterSync?: true;
}

export interface CalendarControllerDeps {
  read(request: CalendarReadRequest): Promise<PlanCalendarRpcResult>;
  readCustom(days: {
    readonly oldest: string;
    readonly newest: string;
  }): Promise<CustomWorkoutsResult>;
  firstDayOfWeek(): FirstDayOfWeek;
  localTodayDateKey(): number;
  publish(state: CalendarViewState): void;
}

export function createCalendarController(deps: CalendarControllerDeps): CalendarController {
  let state: CalendarViewState = CALENDAR_START;
  let target: CalendarRange | null = null;
  let generation = 0;
  let customSeq = 0;
  let edits: ((read: PlanCalendarRead) => PlanCalendarRead)[] = [];

  const publish = (next: CalendarViewState): void => {
    state = next;
    deps.publish(next);
  };

  const todayRange = (): CalendarRange =>
    defaultRange(deps.localTodayDateKey(), deps.firstDayOfWeek());

  const failed = (range: CalendarRange): void => {
    if (state.kind === "ready") {
      target = state.range;
      publish({ ...state, refresh: "failed" });
      return;
    }
    publish({ kind: "unavailable", range });
  };

  const load = async (range: CalendarRange, afterSync = false): Promise<void> => {
    target = range;
    generation += 1;
    const mine = generation;
    edits = [];
    publish(
      state.kind === "ready" ? { ...state, refresh: "refreshing" } : { kind: "loading", range },
    );
    const dates = rangeDates(range);
    const customRead = deps
      .readCustom({ oldest: isoDay(dates.startDateKey), newest: isoDay(dates.endDateKey) })
      .then(customShown, (): CustomWorkoutsShown => ({ kind: "failed", workouts: [] }));
    let result: PlanCalendarRpcResult;
    try {
      result = await deps.read(afterSync ? { ...dates, afterSync: true } : dates);
    } catch {
      if (mine === generation) failed(range);
      return;
    }
    if (mine !== generation) return;
    if (result.status !== "calendar") {
      failed(range);
      return;
    }
    const shownBefore =
      state.kind === "ready" && sameRange(state.range, range) ? state.custom : undefined;
    publish({
      kind: "ready",
      read: edits.reduce((read, edit) => edit(read), result),
      custom:
        shownBefore === undefined || shownBefore.kind === "loading"
          ? { kind: "loading" }
          : { ...shownBefore, readingAgain: true },
      range,
      refresh: "idle",
    });
    const custom = await customRead;
    if (mine !== generation || state.kind !== "ready") return;
    const known =
      state.custom === undefined || state.custom.kind === "loading" ? [] : state.custom.workouts;
    customSeq += 1;
    publish({
      ...state,
      custom: custom.kind === "failed" ? { ...custom, workouts: known } : custom,
    });
  };

  return {
    open: () => load(todayRange()),
    refresh: () => load(target ?? todayRange()),
    refreshAfterSync: () => load(target ?? todayRange(), state.kind === "ready"),
    previous: () => load(shiftRange(target ?? todayRange(), -1)),
    next: () => load(shiftRange(target ?? todayRange(), 1)),
    today: () => load(todayRange()),
    showWeekOf: (dateKey) => load(defaultRange(dateKey, deps.firstDayOfWeek())),
    update(edit) {
      edits.push(edit);
      if (state.kind === "ready") publish({ ...state, read: edit(state.read) });
    },
    customSeq: () => customSeq,
    opened(workout, seenSeq) {
      if (seenSeq !== customSeq || state.kind !== "ready" || state.custom?.kind !== "read") return;
      const workouts = state.custom.workouts.map((shown) =>
        shown.eventId === workout.eventId ? workout : shown,
      );
      publish({ ...state, custom: { ...state.custom, workouts } });
    },
  };
}
