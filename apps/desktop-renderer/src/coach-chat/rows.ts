import type {
  ChatPlan,
  ChatState,
  RunningReply,
  TimelinePageItem,
  WaitingCard,
} from "@enduragent/coach-contract";
import {
  addDays,
  daysBetween,
  localDayOfTime,
  rowStart,
  type FirstDayOfWeek,
} from "../calendar/dates";
import type { CoachReceipt } from "../onboarding/coach-setup";
import { waitingMessages, type ChatSurface } from "./state";

type Turn = Extract<TimelinePageItem["entry"], { kind: "turn" }>;

export interface ChatWeek {
  readonly start: number;
  readonly end: number;
  readonly plan: { readonly week: number; readonly name: string } | "before" | "none" | "unread";
}

export type ChatRow =
  | { readonly kind: "week"; readonly key: string; readonly week: ChatWeek }
  | { readonly kind: "day"; readonly key: string; readonly day: string }
  | { readonly kind: "entry"; readonly key: string; readonly item: TimelinePageItem }
  | { readonly kind: "reply" | "stopped"; readonly key: string; readonly turn: Turn | null }
  | { readonly kind: "waiting" | "workout"; readonly key: string }
  | { readonly kind: "plan-change"; readonly key: string; readonly changeId: string | null }
  | {
      readonly kind: "setup";
      readonly key: string;
      readonly day: string;
      readonly receipt: CoachReceipt;
    };

type PlacedParts = "items" | "reachedStart" | "today" | "workout" | "plan" | "planPlaces";

export interface RowSource extends Pick<ChatState, PlacedParts | "stopped"> {
  readonly replyId: string | undefined;
  readonly replyMessages: RunningReply["messages"] | undefined;
  readonly waitingId: string | undefined;
}

export function rowSource(chat: ChatSurface): RowSource | null {
  if (chat.state === null) return null;
  const { items, reachedStart, today, workout, plan, planPlaces, stopped, reply } = chat.state;
  return {
    items,
    reachedStart,
    today,
    workout,
    plan,
    planPlaces,
    stopped,
    replyId: reply?.turnId,
    replyMessages: reply?.messages,
    waitingId: waitingMessages(chat).head?.submissionId,
  };
}

export function dateKeyOf(day: string): number {
  return Number(day.replaceAll("-", ""));
}

export function weekOf(day: number, plan: ChatPlan | null, firstDay: FirstDayOfWeek): ChatWeek {
  const start = rowStart(day, firstDay);
  const end = addDays(start, 6);
  if (plan === null) return { start, end, plan: "unread" };
  if (plan.active === null) return { start, end, plan: "none" };
  const { name, weeks, start: firstDayOfPlan } = plan.active;
  const planStart = dateKeyOf(firstDayOfPlan);
  const week = Math.floor(daysBetween(planStart, day) / 7);
  if (week < 0) return { start, end: Math.min(end, addDays(planStart, -1)), plan: "before" };
  const afterPlan = addDays(planStart, weeks * 7);
  if (week >= weeks) return { start: Math.max(start, afterPlan), end, plan: "none" };
  const weekStart = addDays(planStart, week * 7);
  return { start: weekStart, end: addDays(weekStart, 6), plan: { week: week + 1, name } };
}

function shownAttempts(items: readonly TimelinePageItem[]): ReadonlyMap<string, TimelinePageItem> {
  const attempts = new Map<string, TimelinePageItem>();
  for (const item of items) {
    if (item.entry.kind !== "turn") continue;
    const { turnId, delivery, coachText } = item.entry;
    const written = delivery !== "retried" && /\S/u.test(coachText);
    if (written || !attempts.has(turnId)) attempts.set(turnId, item);
  }
  return attempts;
}

function isQuestionOf({ replyMessages }: RowSource, entry: TimelinePageItem["entry"]): boolean {
  if (entry.kind !== "decision-requested" || !replyMessages?.length) return false;
  return entry.athleteText === replyMessages.map(({ text }) => text).join("\n\n");
}

function entryTime({ entry }: TimelinePageItem): number {
  return Date.parse("recordedAt" in entry ? entry.recordedAt : entry.completedAt);
}

function setupPlace(
  { items, reachedStart }: RowSource,
  { occurredAtMs }: CoachReceipt,
): number | null {
  if (occurredAtMs === null) return Infinity;
  const after = items.filter((item) => entryTime(item) <= occurredAtMs).at(-1);
  if (after !== undefined) return after.seq;
  return reachedStart || items.length === 0 ? 0 : null;
}

function placedCards(source: RowSource, receipts: readonly CoachReceipt[]) {
  const { items, reachedStart, planPlaces, plan, workout } = source;
  const first = items[0]?.seq ?? 0;
  const pending = new Set(plan?.pending.map(({ changeId }) => changeId));
  const cards: { readonly after: number; readonly row: ChatRow }[] = [];
  for (const { changeId, afterSeq } of planPlaces) {
    const after = afterSeq ?? Infinity;
    if (after < first && !reachedStart && changeId !== null && !pending.has(changeId)) continue;
    cards.push({ after, row: { kind: "plan-change", key: `plan-change:${changeId}`, changeId } });
  }
  if (workout !== null) {
    const row = { kind: "workout", key: `workout:${workout.setId}` } as const;
    cards.push({ after: workout.entrySeq ?? Infinity, row });
  }
  for (const receipt of receipts) {
    const after = setupPlace(source, receipt);
    if (after === null) continue;
    const { occurredAtMs } = receipt;
    const day = occurredAtMs === null ? source.today : localDayOfTime(occurredAtMs);
    cards.push({ after, row: { kind: "setup", key: `setup:${receipt.kind}`, day, receipt } });
  }
  return cards.sort((left, right) => (left.after === right.after ? 0 : left.after - right.after));
}

export function chatRows(
  source: RowSource,
  firstDay: FirstDayOfWeek,
  receipts: readonly CoachReceipt[],
): readonly ChatRow[] {
  const { items, replyId, waitingId, stopped, plan, today } = source;
  const attempts = shownAttempts(items);
  const cards = placedCards(source, receipts);
  const rows: ChatRow[] = [];
  let day = "";
  let week = 0;
  let todayStarted = false;
  const startDay = (next: string, id: string | number): void => {
    if (next === day) return;
    const name = next === today && !todayStarted ? "today" : id;
    todayStarted ||= next === today;
    const nextWeek = weekOf(dateKeyOf(next), plan, firstDay);
    if (nextWeek.start !== week) rows.push({ kind: "week", key: `week:${name}`, week: nextWeek });
    rows.push({ kind: "day", key: `day:${name}`, day: next });
    day = next;
    week = nextWeek.start;
  };
  const place = (row: ChatRow): void => {
    if (row.kind === "setup" && day !== "") startDay(row.day, row.key);
    rows.push(row);
  };
  const cardsBefore = (seq: number): void => {
    while ((cards[0]?.after ?? Infinity) < seq) cards.splice(0, 1).forEach(({ row }) => place(row));
  };
  let stoppedShown = stopped === null || stopped.turnId === replyId;
  for (const item of items) {
    const { seq, localDay, entry } = item;
    cardsBefore(seq);
    const turn = entry.kind === "turn" ? entry : null;
    if (
      turn === null
        ? item === items.at(-1) && isQuestionOf(source, entry)
        : attempts.get(turn.turnId) !== item
    )
      continue;
    if (turn !== null && turn.turnId === replyId) continue;
    startDay(localDay, seq);
    if (turn !== null && turn.turnId === stopped?.turnId) {
      rows.push({ kind: "stopped", key: `turn:${turn.turnId}`, turn });
      stoppedShown = true;
    } else {
      rows.push({
        kind: "entry",
        key: turn === null ? `entry:${seq}` : `turn:${turn.turnId}`,
        item,
      });
    }
  }
  cardsBefore(Infinity);
  if (day !== "" && (!stoppedShown || replyId !== undefined || waitingId !== undefined))
    startDay(today, "now");
  if (!stoppedShown) rows.push({ kind: "stopped", key: `turn:${stopped?.turnId}`, turn: null });
  if (replyId !== undefined) rows.push({ kind: "reply", key: `turn:${replyId}`, turn: null });
  cards.forEach(({ row }) => place(row));
  if (waitingId !== undefined) rows.push({ kind: "waiting", key: `message:${waitingId}` });
  return rows;
}

export const PLAN_CREATION_ROW = "plan-creation";

export function rowOfCard({ card, seq }: WaitingCard, state: ChatState): string {
  switch (card) {
    case "workout":
      return `workout:${state.workout?.setId}`;
    case "plan-change":
      return `plan-change:${state.plan?.pending[0]?.changeId}`;
    case "today-choice":
      return "plan-change:null";
    case "plan-creation":
      return PLAN_CREATION_ROW;
    case "question":
      return `entry:${state.question?.entrySeq ?? seq}`;
    default:
      return `entry:${seq}`;
  }
}
