import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type ReactElement } from "react";
import type { PlanCalendarRead } from "../../calendar/grid";
import type { MovePreview } from "../../calendar/move";
import type { MoveDialogState } from "../../calendar/move-controller";
import { useCalendarText, type CalendarText } from "./calendar-text";
import { moveFocus } from "../focus-landing";
import { useFocusAfterClose } from "./close-focus";
import { KeepFocusButton } from "../kit-next/keep-focus";

type Say = ReturnType<typeof usePhrasebook>["say"];

const STEP = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

const GAP_PX = 12;

function cellOf(dateKey: number): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[role="cell"][data-date-key="${dateKey}"]`);
}

function shiftFor(boxes: readonly DOMRect[], view: DOMRect, dialog: DOMRect): number | null {
  let lower = Number.NEGATIVE_INFINITY;
  let upper = Number.POSITIVE_INFINITY;
  for (const box of boxes) {
    const under = box.right > dialog.left && box.left < dialog.right;
    lower = Math.max(lower, box.bottom - (under ? dialog.top - GAP_PX : view.bottom));
    upper = Math.min(upper, box.top - view.top);
  }
  return lower > upper ? null : Math.min(Math.max(0, lower), upper);
}

function keepTargetClear(frame: HTMLElement, dateKey: number, sourceKey: number | null): boolean {
  const cell = cellOf(dateKey);
  if (cell === null) return false;
  cell.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  const scroller = cell.closest<HTMLElement>("[data-page-scroll]");
  if (scroller === null) return true;
  const view = scroller.getBoundingClientRect();
  const dialog = frame.getBoundingClientRect();
  const target = (cell.querySelector("[data-move-preview]") ?? cell).getBoundingClientRect();
  const swapped = [
    ...(sourceKey === null
      ? []
      : (cellOf(sourceKey)?.querySelectorAll("[data-move-preview]") ?? [])),
  ]
    .map((preview) => preview.getBoundingClientRect())
    .filter((box) => box.right > view.left && box.left < view.right);
  scroller.scrollTop +=
    (swapped.length === 0 ? null : shiftFor([target, ...swapped], view, dialog)) ??
    shiftFor([target], view, dialog) ??
    target.bottom - (dialog.top - GAP_PX);
  return true;
}

function staysText(preview: MovePreview, text: CalendarText, say: Say): string {
  return preview.where.kind === "goes"
    ? say("plan.calendar.move.onIntervals", { weekday: text.weekdayLong(preview.toDateKey) })
    : preview.where.kind === "leaves"
      ? say("plan.calendar.move.leaves", { week: preview.where.week })
      : say("plan.calendar.move.planOnly");
}

function crossingText(
  preview: MovePreview,
  crossing: NonNullable<MovePreview["crossing"]>,
  text: CalendarText,
  say: Say,
): string {
  const moved =
    crossing.moved === null
      ? staysText(preview, text, say)
      : crossing.moved.kind === "off"
        ? say("plan.calendar.move.movedOff", {
            name: preview.workout.name,
            week: crossing.moved.week,
          })
        : say("plan.calendar.move.movedOn", {
            name: preview.workout.name,
            date: text.weekdayDayMonth(preview.toDateKey),
          });
  if (crossing.swapped === null) return moved;
  const names = text.names(preview.clash.map((workout) => workout.name));
  const swapped =
    crossing.swapped.kind === "on"
      ? say("plan.calendar.move.swappedOn", {
          count: preview.clash.length,
          names,
          date: text.weekdayDayMonth(preview.workout.dateKey),
        })
      : say("plan.calendar.move.swappedOff", {
          count: preview.clash.length,
          names,
          week: crossing.swapped.week,
        });
  return `${moved} ${swapped}`;
}

function effect(preview: MovePreview, text: CalendarText, say: Say): string {
  const where =
    preview.crossing === null
      ? staysText(preview, text, say)
      : crossingText(preview, preview.crossing, text, say);
  const weeks = preview.weeks;
  if (weeks === null) return where;
  const totals =
    weeks.kind === "same"
      ? say("plan.calendar.move.weekStays", { total: text.duration(weeks.week.plannedS) })
      : say("plan.calendar.move.weeksChange", {
          from: weeks.from.index,
          fromTotal: text.duration(weeks.fromS),
          to: weeks.to.index,
          toTotal: text.duration(weeks.toS),
        });
  return `${where} ${totals}`;
}

function failure(
  state: Extract<MoveDialogState, { kind: "failed" }>,
  preview: MovePreview,
  text: CalendarText,
  say: Say,
): string {
  switch (state.reason) {
    case "card-open": {
      const opened =
        [preview.workout, ...preview.clash].find(
          (entry) => entry.copy.kind === "changed-in-intervals",
        ) ?? preview.workout;
      return say("plan.calendar.move.cardOpen", { day: text.weekdayDayMonth(opened.dateKey) });
    }
    case "refused":
      return say("plan.calendar.move.refused");
    case "not-movable":
      return say("plan.calendar.move.notMovable");
    case "unavailable":
      return say("plan.calendar.move.failed");
  }
}

export function MoveDialog(props: {
  readonly state: Exclude<MoveDialogState, { kind: "closed" }>;
  readonly preview: MovePreview;
  readonly revision: PlanCalendarRead;
  readonly earlier: number | null;
  readonly later: number | null;
  readonly onDay: (toDateKey: number) => void;
  readonly onSwap: (swap: boolean) => void;
  readonly onMove: () => void;
  readonly onCancel: () => void;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  const frame = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { state, preview, earlier, later } = props;
  useFocusAfterClose(frame, `[data-workout-id="${CSS.escape(preview.workout.id)}"]`);
  const busyOnArrival = useRef(state.kind === "moving");
  useEffect(() => {
    moveFocus(
      heading.current,
      busyOnArrival.current
        ? {}
        : { landing: true, pressedIn: document.querySelector("[data-calendar-grid]") },
    );
  }, [preview.toDateKey]);
  const swapSource = state.swap && preview.canSwap ? preview.workout.dateKey : null;
  const clearKey = `${preview.toDateKey}:${swapSource ?? "none"}`;
  const cleared = useRef<string | null>(null);
  const latest = useRef({ key: clearKey, toDateKey: preview.toDateKey, swapSource });
  useLayoutEffect(() => {
    latest.current = { key: clearKey, toDateKey: preview.toDateKey, swapSource };
    if (frame.current === null || cleared.current === clearKey) return;
    if (keepTargetClear(frame.current, preview.toDateKey, swapSource)) cleared.current = clearKey;
  }, [clearKey, preview.toDateKey, swapSource, props.revision]);
  useEffect(() => {
    const node = frame.current;
    if (node === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const now = latest.current;
      if (cleared.current === now.key) keepTargetClear(node, now.toDateKey, now.swapSource);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const title = say("plan.calendar.move.title", {
    name: preview.workout.name,
    day: text.weekdayDayMonth(preview.toDateKey),
  });
  const busy = state.kind === "moving";
  const clashNames = text.names(
    preview.clash.map((workout) =>
      workout.durationS === null
        ? workout.name
        : `${workout.name} ${text.duration(workout.durationS)}`,
    ),
  );
  return (
    <div
      ref={frame}
      className="absolute right-5 bottom-5 z-20 flex w-85 max-w-full flex-col gap-2.5 rounded-card border border-line bg-surface p-4 shadow-elev-3"
      role="dialog"
      aria-label={title}
      aria-busy={busy}
      data-move-dialog=""
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) props.onCancel();
      }}
    >
      <div className="flex items-start gap-2">
        <h2
          ref={heading}
          tabIndex={-1}
          aria-live="polite"
          className="m-0 min-w-0 flex-1 text-base font-semibold text-ink focus:outline-none"
        >
          {title}
        </h2>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          className={STEP}
          data-usage="calendar.move.earlier"
          aria-label={say("plan.calendar.move.earlier")}
          aria-disabled={busy || earlier === null}
          onClick={() => {
            if (!busy && earlier !== null) props.onDay(earlier);
          }}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          className={STEP}
          data-usage="calendar.move.later"
          aria-label={say("plan.calendar.move.later")}
          aria-disabled={busy || later === null}
          onClick={() => {
            if (!busy && later !== null) props.onDay(later);
          }}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
      <p className="m-0 text-xs text-ink-2" data-move-effect="">
        {effect(preview, text, say)}
      </p>
      {preview.clash.length === 0 ? null : (
        <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
          <legend className="mb-1 p-0 text-xs font-semibold text-ink">
            {say("plan.calendar.move.clash", {
              weekday: text.weekdayLong(preview.toDateKey),
              workouts: clashNames,
            })}
          </legend>
          {preview.canSwap ? (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="move-clash"
                className="mt-0.5 accent-brand"
                checked={state.swap}
                disabled={busy}
                data-usage="calendar.move.swap"
                onChange={() => props.onSwap(true)}
              />
              {say("plan.calendar.move.swap", {
                count: preview.clash.length,
                names: text.names(preview.clash.map((workout) => workout.name)),
                date: text.weekdayDayMonth(preview.workout.dateKey),
              })}
            </label>
          ) : null}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="move-clash"
              className="mt-0.5 accent-brand"
              checked={!state.swap || !preview.canSwap}
              disabled={busy}
              data-usage="calendar.move.keep-both"
              onChange={() => props.onSwap(false)}
            />
            {say("plan.calendar.move.keepBoth", {
              weekday: text.weekdayLong(preview.toDateKey),
            })}
          </label>
        </fieldset>
      )}
      {state.kind === "failed" ? (
        <p
          className="m-0 rounded-ctl border border-danger bg-danger/10 px-3 py-2 text-xs"
          role="alert"
        >
          {failure(state, preview, text, say)}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <KeepFocusButton
          type="button"
          variant="outline"
          disabled={busy}
          data-usage="calendar.move.cancel"
          onClick={props.onCancel}
        >
          {say("plan.calendar.move.cancel")}
        </KeepFocusButton>
        <KeepFocusButton
          type="button"
          disabled={busy}
          data-usage="calendar.move.confirm"
          onClick={props.onMove}
        >
          {say("plan.calendar.move.confirm")}
        </KeepFocusButton>
      </div>
    </div>
  );
}
