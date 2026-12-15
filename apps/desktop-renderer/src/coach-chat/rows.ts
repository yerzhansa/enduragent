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

export interface ChatWeek {
  readonly start: number;
  readonly end: number;
  readonly plan: { readonly week: number; readonly name: string } | "before" | "none" | "unread";
}

export type ChatRow =
  | { readonly kind: "week"; readonly key: string; readonly week: ChatWeek }
  | { readonly kind: "day"; readonly key: string; readonly day: string }
  | { readonly kind: "entry"; readonly key: string; readonly item: TimelinePageItem }
  | {
      readonly kind: "reply" | "stopped";
      readonly key: string;
      readonly item: TimelinePageItem | null;
      readonly links: readonly string[];
    }
  | { readonly kind: "waiting"; readonly key: string; readonly links: readonly string[] }
  | { readonly kind: "workout"; readonly key: string }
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
  const { items, replyId, replyMessages, waitingId, stopped, plan, today } = source;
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
  const replyLinks = messageNames(replyMessages);
  const reply = { kind: "reply", key: `turn:${replyId}`, item: null, links: replyLinks } as const;
  let replyShown = replyId === undefined;
  let stoppedShown = stopped === null || stopped.turnId === replyId;
  for (const item of items) {
    const { seq, localDay, entry } = item;
    cardsBefore(seq);
    const turn = entry.kind === "turn" ? entry : null;
    if (turn === null && item === items.at(-1) && isQuestionOf(source, entry)) {
      replyLinks.push(`entry:${seq}`);
      continue;
    }
    if (turn !== null && attempts.get(turn.turnId) !== item) continue;
    const running = turn !== null && turn.turnId === replyId;
    const storedAsItEnds = running && turn.delivery === undefined;
    const retrying = running && !storedAsItEnds;
    if (!retrying || localDay === today) startDay(localDay, seq);
    if (retrying) continue;
    if (storedAsItEnds) {
      rows.push(reply);
      replyShown = true;
      continue;
    }
    if (turn !== null && turn.turnId === stopped?.turnId) {
      const links = messageNames(stopped.messages);
      rows.push({ kind: "stopped", key: `turn:${turn.turnId}`, item, links });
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
  if (day !== "" && (!stoppedShown || !replyShown || waitingId !== undefined))
    startDay(today, "now");
  if (!stoppedShown) {
    const links = messageNames(stopped?.messages);
    rows.push({ kind: "stopped", key: `turn:${stopped?.turnId}`, item: null, links });
  }
  if (!replyShown) rows.push(reply);
  cards.forEach(({ row }) => place(row));
  if (waitingId !== undefined)
    rows.push({ kind: "waiting", key: `message:${waitingId}`, links: [] });
  return rows;
}

function messageNames(messages: RunningReply["messages"] | undefined): string[] {
  return messages?.map(({ messageId }) => `message:${messageId}`) ?? [];
}

export interface ShownRows {
  readonly rows: readonly ChatRow[];
  readonly keys: readonly string[];
  readonly names: ReadonlyMap<string, string>;
}

export function keepRows(rows: readonly ChatRow[], before: ReadonlyMap<string, string>): ShownRows {
  const shown = withRetriedMessage(rows, before);
  const names = new Map<string, string>();
  const used = new Set<string>();
  const keys = shown.map((row) => {
    const own = "links" in row ? [row.key, ...row.links] : [row.key];
    const kept = own
      .map((name) => before.get(name))
      .find((key) => key !== undefined && !used.has(key));
    const key = kept ?? unusedKey(row.key, used);
    used.add(key);
    for (const name of own) names.set(name, key);
    return key;
  });
  // A retried turn can show with no waiting row for a while; keep its message names, so that the
  // waiting row takes the turn's place when it comes back.
  for (const [name, key] of before) if (used.has(key) && !names.has(name)) names.set(name, key);
  return { rows: shown, keys, names };
}

function unusedKey(key: string, used: ReadonlySet<string>): string {
  let next = key;
  for (let copy = 2; used.has(next); copy += 1) next = `${key}#${copy}`;
  return next;
}

function withRetriedMessage(
  rows: readonly ChatRow[],
  before: ReadonlyMap<string, string>,
): readonly ChatRow[] {
  const waiting = rows.find((row) => row.kind === "waiting");
  const was = waiting === undefined ? undefined : before.get(waiting.key);
  if (waiting?.kind !== "waiting" || was === undefined) return rows;
  const stopped = rows.find(
    (row) => row.kind === "entry" && row.item.entry.kind === "turn" && before.get(row.key) === was,
  );
  if (stopped === undefined) return rows;
  const retried = { ...waiting, links: [stopped.key] };
  return rows.flatMap((row) => (row === waiting ? [] : row === stopped ? [retried] : [row]));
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
