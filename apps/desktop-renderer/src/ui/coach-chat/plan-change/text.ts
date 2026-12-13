import {
  PlanChangeEventSourceSchema,
  PlanChangeFtpSourcesSchema,
  PlanChangeIntentSchema,
  PlanChangeRequestSchema,
  type DecidedPlanChange,
  type PlanChangeApplyResult,
  type PlanChangeIntent,
  type PlanChangeIntervals,
  type PlanChangeKeptEdit,
  type PlanChangeModel,
  type PlanChangeReceipt,
  type PlanChangeWorkout,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import type { Phrasebook } from "@enduragent/i18n/messages";
import { dateKeyOf } from "../../../coach-chat/rows";
import type { CalendarText } from "../../calendar/calendar-text";

type Row = PlanChangeModel["diff"][number];
type MarkedRow = Row & { readonly keptEdit: PlanChangeKeptEdit };
export type FormatDate = (civil: string) => string;

const LIMIT_CHANGES: ReadonlySet<PlanChangeModel["intent"]["kind"]> = new Set([
  "weekday-duration",
  "weekday-unavailable",
  "hard-weekday",
  "weekly-duration",
  "longest-workout",
  "easy-ride",
  "supporting-event",
] satisfies PlanChangeIntent["kind"][]);

const FULL_CARD_INTENTS: ReadonlySet<PlanChangeModel["intent"]["kind"]> = new Set([
  "ftp",
  "supporting-event",
  "inverse",
]);

const DAYS: readonly CatalogKey[] = [
  "coachChat.planChange.day.mon",
  "coachChat.planChange.day.tue",
  "coachChat.planChange.day.wed",
  "coachChat.planChange.day.thu",
  "coachChat.planChange.day.fri",
  "coachChat.planChange.day.sat",
  "coachChat.planChange.day.sun",
];

const KEPT_LINES = {
  shortened: [
    "coachChat.planChange.keptEdit.shortened",
    "coachChat.planChange.keptEdit.shortenedNoDate",
  ],
  lengthened: [
    "coachChat.planChange.keptEdit.lengthened",
    "coachChat.planChange.keptEdit.lengthenedNoDate",
  ],
  changed: ["coachChat.planChange.keptEdit.changed", "coachChat.planChange.keptEdit.changedNoDate"],
  moved: ["coachChat.planChange.keptEdit.moved", "coachChat.planChange.keptEdit.movedNoDate"],
} satisfies Record<
  Exclude<PlanChangeKeptEdit["edit"], "deleted">,
  readonly [CatalogKey, CatalogKey]
>;

export const DECIDED_LINES = {
  applied: "coachChat.planChange.decided.applied",
  cancelled: "coachChat.planChange.decided.cancelled",
  superseded: "coachChat.planChange.decided.superseded",
  stale: "coachChat.planChange.decided.stale",
} satisfies Record<DecidedPlanChange["status"], CatalogKey>;

export const SENT_LINES = {
  written: "coachChat.planChange.sent.written",
  "written-later-weeks": "coachChat.planChange.sent.writtenLaterWeeks",
  "later-weeks": "coachChat.planChange.sent.laterWeeks",
  waiting: "coachChat.planChange.sent.waiting",
  "not-connected": "coachChat.planChange.sent.notConnected",
  unchanged: "coachChat.planChange.sent.unchanged",
} satisfies Record<PlanChangeIntervals, CatalogKey>;

export const REFUSED_LINES = {
  "stale-version": "coachChat.planChange.refused.stale",
  "event-source-changed": "coachChat.planChange.refused.eventChanged",
  "ftp-sources-changed": "coachChat.planChange.refused.ftpChanged",
  "race-window": "coachChat.planChange.refused.raceWindow",
  "not-pending": "coachChat.planChange.refused.notPending",
  "day-changed": "coachChat.planChange.refused.dayChanged",
  "not-eligible": "coachChat.planChange.refused.notEligible",
} satisfies Partial<
  Record<Extract<PlanChangeApplyResult, { status: "rejected" }>["reason"], CatalogKey>
>;
export type Refusal = keyof typeof REFUSED_LINES;

export interface OneWorkoutChange {
  readonly name: string;
  readonly date: string;
  readonly beforeMinutes: number;
  readonly afterMinutes: number;
}

type ShortWorkout = Pick<PlanChangeWorkout, "name" | "kind" | "date" | "minutes">;
interface ShortRow {
  readonly before: ShortWorkout | null;
  readonly after: ShortWorkout | null;
  readonly keptEdit?: unknown;
}

export type SentLine = (typeof SENT_LINES)[PlanChangeIntervals];

export function written(sent: PlanChangeIntervals | null): boolean {
  return sent === "written" || sent === "written-later-weeks";
}

export function sentLine(
  change: Parameters<typeof oneWorkoutChange>[0],
  sent: PlanChangeIntervals | null,
): SentLine | null {
  if (sent === null || (written(sent) && oneWorkoutChange(change) !== null)) return null;
  return SENT_LINES[sent];
}

export function oneWorkoutChange(change: {
  readonly intent: PlanChangeModel["intent"];
  readonly diff?: readonly Row[];
  readonly shortDiff?: readonly ShortRow[];
}): OneWorkoutChange | null {
  const rows: readonly ShortRow[] = change.diff ?? change.shortDiff ?? [];
  if (rows.length !== 1 || FULL_CARD_INTENTS.has(change.intent.kind)) return null;
  const [row] = rows;
  if (row === undefined || row.keptEdit !== undefined) return null;
  const { before, after } = row;
  if (before === null || after === null || before.date === null) return null;
  if (before.date !== after.date || before.kind === "event") return null;
  if (before.kind !== after.kind || before.name !== after.name) return null;
  return {
    name: after.name,
    date: before.date,
    beforeMinutes: before.minutes,
    afterMinutes: after.minutes,
  };
}

function workoutValue(
  workout: PlanChangeWorkout | null,
  { say, format }: Phrasebook,
  formatDate: FormatDate,
): string {
  if (workout === null) return say("coachChat.planChange.notInPlan");
  const date =
    workout.date === null ? say("coachChat.planChange.undated") : formatDate(workout.date);
  const minutes = format.number(workout.minutes, { useGrouping: false });
  return workout.power === null
    ? say("coachChat.planChange.workoutValue", { date, minutes })
    : say("coachChat.planChange.workoutPower", {
        date,
        minutes,
        watts: format.number(workout.power, { useGrouping: false }),
      });
}

export function differenceText(
  change: Pick<PlanChangeModel, "intent">,
  row: Row,
  phrasebook: Phrasebook,
  formatDate: FormatDate,
): string {
  const { say } = phrasebook;
  const { before, after } = row;
  if (before?.kind === "ftp-test" && LIMIT_CHANGES.has(change.intent.kind)) {
    if (after === null) {
      switch (row.reason) {
        case "race-window":
          return say("coachChat.planChange.ftpTestRemovedRaceWindow");
        case "weekly-hours":
          return say("coachChat.planChange.ftpTestRemovedWeeklyHours");
        case "hard-week-done":
          return say("coachChat.planChange.ftpTestRemovedHardWeekDone");
        default:
          return say("coachChat.planChange.ftpTestRemoved");
      }
    }
    if (after.date !== null && after.date !== before.date)
      return say("coachChat.planChange.ftpTestMoved", { date: formatDate(after.date) });
  }
  const values = {
    before: workoutValue(before, phrasebook, formatDate),
    after: workoutValue(after, phrasebook, formatDate),
  };
  return before !== null && after !== null && before.name !== after.name
    ? say("coachChat.planChange.renamedDifference", { ...values, name: after.name })
    : say("coachChat.planChange.difference", values);
}

type WeekTotals = PlanChangeModel["totals"]["before"]["weeks"];

function weekMinutes(weeks: WeekTotals, number: number): number {
  return weeks.find((week) => week.number === number)?.minutes ?? 0;
}

function datedMinutes(workout: PlanChangeWorkout | null): number {
  return workout === null || workout.date === null ? 0 : workout.minutes;
}

export function splitWeeks(change: PlanChangeModel): {
  readonly changedWeeks: readonly number[];
  readonly unchangedWeeks: readonly number[];
} {
  const { before, after } = change.totals;
  const weeks = [...new Set([...before.weeks, ...after.weeks].map((week) => week.number))];
  const weekDelta = (number: number) =>
    Math.abs(weekMinutes(after.weeks, number) - weekMinutes(before.weeks, number));
  const rowDeltas = change.diff.map((row) =>
    Math.abs(datedMinutes(row.after) - datedMinutes(row.before)),
  );
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const rowsStayOnTheirDay = change.diff.every(
    (row) =>
      row.before?.date == null || row.after?.date == null || row.before.date === row.after.date,
  );
  const totalsTraceEveryWorkout =
    rowsStayOnTheirDay &&
    rowDeltas.every((delta) => delta > 0) &&
    sum(rowDeltas) === sum(weeks.map(weekDelta));
  const unchanged = (number: number) =>
    totalsTraceEveryWorkout &&
    before.weeks.some((week) => week.number === number) &&
    after.weeks.some((week) => week.number === number) &&
    weekDelta(number) === 0;
  return {
    changedWeeks: weeks.filter((number) => !unchanged(number)),
    unchangedWeeks: weeks.filter(unchanged),
  };
}

export function markedRows(change: PlanChangeModel): MarkedRow[] {
  return change.diff.flatMap((row) =>
    row.keptEdit === undefined ? [] : [{ ...row, keptEdit: row.keptEdit }],
  );
}

export function keptDay(row: Row, text: CalendarText): string {
  const kept = row.before ?? row.after;
  if (kept === null) return "";
  return kept.date === null ? kept.name : text.weekdayDay(dateKeyOf(kept.date));
}

function editedDay(value: string | null): number | null {
  if (value === null) return null;
  const at = new Date(Date.parse(value));
  if (!Number.isFinite(at.getTime())) return null;
  return at.getFullYear() * 10_000 + (at.getMonth() + 1) * 100 + at.getDate();
}

export function keptEditLine(row: MarkedRow, text: CalendarText, say: Phrasebook["say"]): string {
  const { before, after, keptEdit } = row;
  const day = keptDay(row, text);
  if (after === null) return say("coachChat.planChange.keptEdit.removes", { day });
  const coach = text.duration(after.minutes * 60);
  if (keptEdit.edit === "deleted") {
    return say("coachChat.planChange.keptEdit.deleted", { day, name: after.name, coach });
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
  const [dated, undated] = KEPT_LINES[edit];
  return say(edited === null ? undated : dated, {
    day,
    name: kept.name,
    kept: text.duration(kept.minutes * 60),
    coach,
    coachDay: after.date === null ? after.name : text.weekdayDay(dateKeyOf(after.date)),
    date: edited === null ? "" : text.dayMonth(edited),
  });
}

export type ReceiptLine =
  | PlanChangeReceipt
  | { readonly kind: "keep-easy-ended"; readonly hardFrom: string };

export function receiptLines(receipt: PlanChangeReceipt): readonly ReceiptLine[] {
  return receipt.kind === "keep-easy" && receipt.ended !== null
    ? [receipt, { kind: "keep-easy-ended", hardFrom: receipt.ended.hardFrom }]
    : [receipt];
}

export function receiptText(line: ReceiptLine, say: Phrasebook["say"], day: FormatDate): string {
  switch (line.kind) {
    case "life-happened": {
      const { result } = line;
      const date = day(line.date);
      if (result.kind === "ride")
        return say("coachChat.planChange.receipt.ride", { date, minutes: result.minutes });
      return result.kind === "rest"
        ? say("coachChat.planChange.receipt.rest", { date })
        : say("coachChat.planChange.receipt.pool", { date });
    }
    case "life-happened-undone":
      return say("coachChat.planChange.receipt.undone", { date: day(line.date) });
    case "keep-easy":
      return say("coachChat.planChange.receipt.keepEasy", { date: day(line.end) });
    case "feel-better":
      return say("coachChat.planChange.receipt.feelBetter", { date: day(line.hardFrom) });
    case "keep-easy-ended":
      return say("coachChat.planChange.receipt.keepEasyEnded", { date: day(line.hardFrom) });
  }
}

function ftpSources(value: unknown, { say, format }: Phrasebook): string | null {
  const parsed = PlanChangeFtpSourcesSchema.safeParse(value);
  if (!parsed.success) return null;
  const provider = "intervals.icu";
  const labels = {
    manual: say("coachChat.planChange.premise.ftpManual"),
    "intervals-ftp": say("coachChat.planChange.premise.ftpIntervals", { provider }),
    "intervals-eftp": say("coachChat.planChange.premise.ftpIntervalsEstimate", { provider }),
  };
  const watts = (value: number) => format.number(value, { useGrouping: false });
  const lines = parsed.data.candidates.map((candidate) =>
    say(
      candidate.selected
        ? "coachChat.planChange.premise.ftpSelected"
        : "coachChat.planChange.premise.ftpCandidate",
      { source: labels[candidate.source], watts: watts(candidate.watts) },
    ),
  );
  if (parsed.data.requestedFtp !== null)
    lines.push(
      say("coachChat.planChange.premise.ftpEntry", { watts: watts(parsed.data.requestedFtp) }),
    );
  return lines.join("\n");
}

export function premiseValue(
  premise: PlanChangeModel["premises"][number],
  phrasebook: Phrasebook,
  formatDate: FormatDate,
): string | null {
  const { say, format } = phrasebook;
  const number = (value: number) => format.number(value, { useGrouping: false });
  switch (premise.id) {
    case "confirmed-limits":
      return typeof premise.value === "string" && premise.value.trim() !== ""
        ? premise.value
        : say("coachChat.planChange.none");
    case "request": {
      const parsed = PlanChangeRequestSchema.safeParse(premise.value);
      return parsed.success && parsed.data.kind === "text" ? parsed.data.text : null;
    }
    case "ftp-sources":
      return ftpSources(premise.value, phrasebook);
    case "event-source": {
      const parsed = PlanChangeEventSourceSchema.safeParse(premise.value);
      return parsed.success
        ? say("coachChat.planChange.eventValue", {
            name: parsed.data.name,
            date: formatDate(parsed.data.date),
            role: parsed.data.category,
          })
        : null;
    }
    case "undone-change": {
      const { value } = premise;
      return value !== null && typeof value === "object" && "title" in value
        ? String(value.title)
        : null;
    }
  }
  const parsed = PlanChangeIntentSchema.safeParse(premise.value);
  if (!parsed.success) return null;
  const intent = parsed.data;
  const day = (value: number) => say(DAYS[value - 1] ?? "coachChat.planChange.day.mon");
  switch (intent.kind) {
    case "weekday-duration":
      return say("coachChat.planChange.premise.weekdayMinutes", {
        day: day(intent.day),
        minutes: number(intent.minutes),
      });
    case "weekday-unavailable":
      return say("coachChat.planChange.premise.weekdayBlocked", { day: day(intent.day) });
    case "hard-weekday":
      return say("coachChat.planChange.premise.weekdayEasy", { day: day(intent.day) });
    case "weekly-duration":
      return say("coachChat.planChange.premise.weeklyHours", {
        count: intent.hours,
        hours: number(intent.hours),
      });
    case "longest-workout":
      return say("coachChat.planChange.premise.minutes", { minutes: number(intent.minutes) });
    case "ftp":
      return say("coachChat.planChange.premise.watts", { watts: number(intent.watts) });
    default:
      return null;
  }
}
