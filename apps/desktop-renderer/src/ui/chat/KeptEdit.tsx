import type { PlanChangeKeptEdit, PlanChangeModel } from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { useCalendarText, type CalendarText } from "../calendar/calendar-text";

type Row = PlanChangeModel["diff"][number];
type MarkedRow = Row & { readonly keptEdit: PlanChangeKeptEdit };
type Say = ReturnType<typeof usePhrasebook>["say"];

const LINES = {
  shortened: ["chat.planChange.keptEdit.shortened", "chat.planChange.keptEdit.shortenedNoDate"],
  lengthened: ["chat.planChange.keptEdit.lengthened", "chat.planChange.keptEdit.lengthenedNoDate"],
  changed: ["chat.planChange.keptEdit.changed", "chat.planChange.keptEdit.changedNoDate"],
  moved: ["chat.planChange.keptEdit.moved", "chat.planChange.keptEdit.movedNoDate"],
} satisfies Record<
  Exclude<PlanChangeKeptEdit["edit"], "deleted">,
  readonly [CatalogKey, CatalogKey]
>;

export function markedRows(change: PlanChangeModel): MarkedRow[] {
  return change.diff.flatMap((row) =>
    row.keptEdit === undefined ? [] : [{ ...row, keptEdit: row.keptEdit }],
  );
}

function dateKeyOf(date: string): number {
  return Number(date.replaceAll("-", ""));
}

function editedDay(value: string | null): number | null {
  if (value === null) return null;
  const at = new Date(Date.parse(value));
  if (!Number.isFinite(at.getTime())) return null;
  return at.getFullYear() * 10_000 + (at.getMonth() + 1) * 100 + at.getDate();
}

export function keptDay(row: Row, text: CalendarText): string {
  const kept = row.before ?? row.after;
  if (kept === null) return "";
  return kept.date === null ? kept.name : text.weekdayDay(dateKeyOf(kept.date));
}

function lineOf(row: MarkedRow, text: CalendarText, say: Say): string {
  const { before, after, keptEdit } = row;
  const day = keptDay(row, text);
  if (after === null) return say("chat.planChange.keptEdit.removes", { day });
  const coach = text.duration(after.minutes * 60);
  if (keptEdit.edit === "deleted") {
    return say("chat.planChange.keptEdit.deleted", { day, name: after.name, coach });
  }
  const kept = before ?? after;
  const movedByCoach = after.date !== kept.date;
  const edit =
    keptEdit.edit === "moved"
      ? movedByCoach
        ? "moved"
        : "changed"
      : keptEdit.edit === "changed" || movedByCoach || after.minutes === kept.minutes
        ? "changed"
        : keptEdit.edit;
  const edited = editedDay(keptEdit.editedAt);
  const [dated, undated] = LINES[edit];
  return say(edited === null ? undated : dated, {
    day,
    name: kept.name,
    kept: text.duration(kept.minutes * 60),
    coach,
    coachDay: after.date === null ? after.name : text.weekdayDay(dateKeyOf(after.date)),
    date: edited === null ? "" : text.dayMonth(edited),
  });
}

export function KeptEditMark(props: { readonly keptEdit: PlanChangeKeptEdit }): ReactElement {
  const { say } = usePhrasebook();
  return (
    <div className="mt-1">
      <span
        data-kept-edit-mark={props.keptEdit.updated ? "updated" : "replaces"}
        className="inline-flex items-center gap-1.5 rounded-full bg-warn/10 px-2 py-0.5 text-xs leading-4 font-semibold text-ink"
      >
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warn" />
        {say(
          props.keptEdit.updated
            ? "chat.planChange.keptEdit.markUpdated"
            : "chat.planChange.keptEdit.mark",
        )}
      </span>
    </div>
  );
}

export function KeptEditLines(props: { readonly change: PlanChangeModel }): ReactElement | null {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  const rows = markedRows(props.change);
  if (rows.length === 0) return null;
  return (
    <div data-kept-edit-lines className="grid gap-1 py-row">
      {rows.map((row) => (
        <p key={row.workoutId} className="m-0 text-xs leading-4 text-ink-2">
          {lineOf(row, text, say)}
        </p>
      ))}
    </div>
  );
}
