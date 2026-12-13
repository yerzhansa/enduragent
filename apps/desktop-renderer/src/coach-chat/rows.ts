import type { ChatPlan, ChatState, TimelinePageItem } from "@enduragent/coach-contract";
import { addDays, daysBetween, rowStart, type FirstDayOfWeek } from "../calendar/dates";
import type { WaitingMessage } from "./state";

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
  | { readonly kind: "waiting"; readonly key: string; readonly message: WaitingMessage }
  | { readonly kind: "workout"; readonly key: string }
  | { readonly kind: "plan-change"; readonly key: string; readonly changeId: string | null };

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

function isQuestionOf(reply: ChatState["reply"], entry: TimelinePageItem["entry"]): boolean {
  if (entry.kind !== "decision-requested" || !reply?.messages.length) return false;
  return entry.athleteText === reply.messages.map(({ text }) => text).join("\n\n");
}

function placedCards({ items, reachedStart, planPlaces, plan, workout }: ChatState) {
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
  return cards.sort((left, right) => (left.after === right.after ? 0 : left.after - right.after));
}

export function chatRows(
  state: ChatState,
  sending: readonly WaitingMessage[],
  firstDay: FirstDayOfWeek,
): readonly ChatRow[] {
  const { items, reply, stopped, plan, today } = state;
  const attempts = shownAttempts(items);
  const cards = placedCards(state);
  const rows: ChatRow[] = [];
  let day = "";
  let week = 0;
  const startDay = (next: string, id: string | number): void => {
    if (next === day) return;
    const nextWeek = weekOf(dateKeyOf(next), plan, firstDay);
    if (nextWeek.start !== week) rows.push({ kind: "week", key: `week:${id}`, week: nextWeek });
    rows.push({ kind: "day", key: `day:${id}`, day: next });
    day = next;
    week = nextWeek.start;
  };
  const cardsBefore = (seq: number): void => {
    while ((cards[0]?.after ?? Infinity) < seq)
      rows.push(...cards.splice(0, 1).map(({ row }) => row));
  };
  let stoppedShown = stopped === null || stopped.turnId === reply?.turnId;
  for (const item of items) {
    const { seq, localDay, entry } = item;
    cardsBefore(seq);
    const turn = entry.kind === "turn" ? entry : null;
    if (
      turn === null
        ? item === items.at(-1) && isQuestionOf(reply, entry)
        : attempts.get(turn.turnId) !== item
    )
      continue;
    if (turn !== null && turn.turnId === reply?.turnId) continue;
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
  if (day !== "" && (!stoppedShown || reply !== null || sending.length > 0))
    startDay(today, "today");
  if (!stoppedShown) rows.push({ kind: "stopped", key: `turn:${stopped?.turnId}`, turn: null });
  if (reply !== null) rows.push({ kind: "reply", key: `turn:${reply.turnId}`, turn: null });
  rows.push(...cards.map(({ row }) => row));
  for (const message of sending)
    rows.push({ kind: "waiting", key: `message:${message.submissionId}`, message });
  return rows;
}
