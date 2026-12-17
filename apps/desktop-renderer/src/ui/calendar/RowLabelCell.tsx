import type { PlanCalendarWeek, PlanCalendarWeekStatus } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import {
  customSeconds,
  weekTiming,
  type CalendarRow,
  type CalendarRowLabel,
  type CalendarTiming,
} from "../../calendar/grid";
import type { CalendarText } from "./calendar-text";

type Say = ReturnType<typeof usePhrasebook>["say"];

function statusLine(
  status: PlanCalendarWeekStatus,
  connected: boolean,
  say: Say,
  text: CalendarText,
): string | null {
  switch (status.kind) {
    case "passed":
      return null;
    case "on-intervals":
      return say("plan.calendar.status.onIntervals");
    case "goes-out":
      return connected
        ? say("plan.calendar.status.goesOut", { date: text.weekdayDayMonth(status.onDateKey) })
        : say("plan.calendar.status.notConnected");
    case "approve-from":
      return connected
        ? say("plan.calendar.status.approveFrom", { date: text.weekdayDayMonth(status.onDateKey) })
        : say("plan.calendar.status.notConnected");
    case "waiting-for-first-approve":
    case "waiting-for-week-approve":
      return say("plan.calendar.status.waitingForApprove");
    case "due":
      return connected
        ? say("plan.calendar.status.notSentYet")
        : say("plan.calendar.status.notConnected");
  }
}

function weekLines(
  week: PlanCalendarWeek,
  timing: CalendarTiming,
  connected: boolean,
  say: Say,
  text: CalendarText,
): readonly string[] {
  const planned = text.duration(week.plannedS);
  const status = statusLine(week.status, connected, say, text);
  if (timing !== "future") {
    return [
      say("plan.calendar.doneOf", { done: text.duration(week.doneS), planned }),
      ...(week.toConfirm > 0
        ? [say("plan.calendar.week.toConfirm", { count: week.toConfirm })]
        : []),
      ...(timing === "current" && status !== null && week.status.kind !== "on-intervals"
        ? [status]
        : []),
    ];
  }
  if (week.status.kind === "on-intervals") {
    return [say("plan.calendar.week.planned", { planned }), ...(status === null ? [] : [status])];
  }
  return [say("plan.calendar.week.planOnly", { planned }), ...(status === null ? [] : [status])];
}

export function RowLabelCell(props: {
  readonly label: CalendarRowLabel;
  readonly row: CalendarRow;
  readonly today: number;
  readonly connected: boolean;
  readonly text: CalendarText;
}): ReactElement {
  const { say } = usePhrasebook();
  const { label, row, text, today, connected } = props;
  const lines: string[] = [];
  const customS = customSeconds(row);
  const custom =
    customS === null
      ? []
      : [say("plan.calendar.custom.weekTotal", { duration: text.duration(customS) })];
  const withCustom = (planLines: readonly string[]): string[] => [
    ...planLines.slice(0, 1),
    ...custom,
    ...planLines.slice(1),
  ];
  let title: string;
  switch (label.kind) {
    case "training-week":
      title = say("plan.calendar.week.label", { week: label.week.index });
      lines.push(text.weekRange(label.week.startDateKey, label.week.endDateKey));
      lines.push(...withCustom(weekLines(label.week, label.timing, connected, say, text)));
      break;
    case "week-start":
      title = say("plan.calendar.week.label", { week: label.week.index });
      lines.push(
        say("plan.calendar.week.startsOn", {
          date: text.weekdayDayMonth(label.week.startDateKey),
        }),
      );
      lines.push(
        ...withCustom(
          weekLines(
            label.week,
            weekTiming(label.week.startDateKey, label.week.endDateKey, today),
            connected,
            say,
            text,
          ),
        ),
      );
      break;
    case "crossing":
      title = say("plan.calendar.week.crossing", { from: label.from, to: label.to.index });
      lines.push(
        say("plan.calendar.week.nextStarts", {
          week: label.to.index,
          date: text.weekdayDayMonth(label.to.startDateKey),
        }),
      );
      lines.push(
        ...withCustom(
          weekLines(
            label.to,
            weekTiming(label.to.startDateKey, label.to.endDateKey, today),
            connected,
            say,
            text,
          ),
        ),
      );
      break;
    case "week-end":
      title = say("plan.calendar.week.label", { week: label.week.index });
      lines.push(
        say("plan.calendar.week.endsOn", { date: text.weekdayDayMonth(label.week.endDateKey) }),
      );
      lines.push(...custom);
      break;
    case "dates":
      title = text.weekRange(row.startDateKey, row.endDateKey);
      lines.push(...custom);
      if (label.keptS !== null) {
        lines.push(say("plan.calendar.week.planned", { planned: text.duration(label.keptS) }));
      }
      if (label.count === 0) {
        if (label.timing !== "past" && label.kept === 0 && customS === null) {
          lines.push(say("plan.calendar.week.nothingPlanned"));
        }
      } else if (label.timing === "current") {
        lines.push(say("plan.calendar.week.soFar", { duration: text.duration(label.durationS) }));
      } else {
        lines.push(
          say("plan.calendar.week.activities", {
            duration: text.duration(label.durationS),
            count: label.count,
          }),
        );
      }
      if (label.load !== null) lines.push(say("plan.calendar.week.load", { load: label.load }));
      break;
  }
  return (
    <div
      className="sticky left-0 z-1 -mr-px flex flex-col gap-px border-t border-r border-line bg-surface-2 px-2.5 py-2 text-xs text-ink-2"
      role="rowheader"
    >
      <span className="text-sm font-semibold text-ink">{title}</span>
      {lines.map((line, index) => (
        <span key={`${index}-${line}`}>{line}</span>
      ))}
    </div>
  );
}
