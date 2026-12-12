import {
  morningCheckCardId,
  SYNC_PROBLEM_CARD_PREFIX,
  type ChatState,
  type ListPlansResult,
  type PlanPlace,
  type WaitingCard,
} from "@enduragent/coach-contract";
import { cardResolvedEntryId } from "../coach-timeline/card-records.js";
import type { DesktopChatPorts } from "./ports.js";

const REPLY_COMMAND = "chat-reply:";
const ULID_DIGITS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const WAITING_WORKOUT: ReadonlySet<string> = new Set(["updating", "ready", "partial", "unsure"]);

export function replyCommandId(turnId: string): string {
  return `${REPLY_COMMAND}${turnId}`;
}

function ulidTime(id: string): number {
  return [...id].slice(0, 10).reduce((time, digit) => time * 32 + ULID_DIGITS.indexOf(digit), 0);
}

async function replyTurns(ports: Pick<DesktopChatPorts, "store">) {
  const rows = await ports.store.all(
    "SELECT command_id, json_extract(aggregate_refs_json,'$.planChangeId') AS change_id FROM planning_command WHERE command_name='plan_change.preview' AND substr(command_id,1,?)=?",
    [REPLY_COMMAND.length, REPLY_COMMAND],
  );
  return new Map(
    rows.map((row) => [String(row.change_id), String(row.command_id).slice(REPLY_COMMAND.length)]),
  );
}

export interface OpenTurns {
  readonly running: string | null;
  readonly unfinished: readonly (string | null)[];
}

export async function planPlaces(
  ports: Pick<DesktopChatPorts, "store" | "conversation">,
  plan: ListPlansResult,
  open: OpenTurns,
): Promise<PlanPlace[]> {
  const erased = new Set(plan.conversationErasedChangeIds);
  const changes = plan.changes.filter(({ changeId }) => !erased.has(changeId));
  const turns = changes.length === 0 ? new Map<string, string>() : await replyTurns(ports);
  const turnIds = changes.flatMap(({ changeId }) => turns.get(changeId) ?? []);
  const last = await ports.conversation.lastEntriesOfTurns(turnIds);
  const seqAt = async (atMs: number) => (await ports.conversation.lastEntryAt(atMs))?.seq ?? 0;
  const places: PlanPlace[] = [];
  for (const { changeId } of changes) {
    const turnId = turns.get(changeId);
    const entry = turnId === undefined ? undefined : last.get(turnId);
    const atEnd =
      turnId !== undefined &&
      (turnId === open.running || (entry === undefined && open.unfinished.includes(turnId)));
    const afterSeq = atEnd ? null : (entry?.seq ?? (await seqAt(ulidTime(changeId))));
    places.push({ changeId, afterSeq });
  }
  const choice = plan.active?.todayChoice ?? null;
  if (choice !== null) places.push({ changeId: null, afterSeq: await seqAt(choice.dayStartMs) });
  return places;
}

export async function waitingCards(
  ports: Pick<DesktopChatPorts, "conversation" | "timeline">,
  state: Pick<ChatState, "today" | "plan" | "planPlaces" | "question" | "workout">,
): Promise<WaitingCard[]> {
  const { timeline, conversation } = ports;
  const found: (readonly [WaitingCard["card"], number | null | undefined])[] = [];
  const daily = [
    ["morning-check", await conversation.readCardEntry(morningCheckCardId(state.today))],
    ["missed-workout", await conversation.readNewestCardEntry("card:missed-workout:")],
    ["sync-problem", await conversation.readNewestCardEntry(SYNC_PROBLEM_CARD_PREFIX)],
  ] as const;
  for (const [card, entry] of daily) {
    if (entry === undefined || (card !== "sync-problem" && entry.localDay !== state.today))
      continue;
    const decided = await conversation.readCardEntry(cardResolvedEntryId(entry.id));
    if (decided === undefined) found.push([card, entry.seq]);
  }
  const { question, workout, plan } = state;
  if (question?.answer === "open") found.push(["question", question.entrySeq]);
  if (workout !== null && WAITING_WORKOUT.has(workout.state.kind)) {
    found.push(["workout", workout.entrySeq]);
  }
  const place = (id: string | null) => state.planPlaces.find((p) => p.changeId === id)?.afterSeq;
  for (const { changeId, status } of plan.changes) {
    if (status === "pending") found.push(["plan-change", place(changeId)]);
  }
  if (plan.active?.todayChoice?.eligible.length) found.push(["today-choice", place(null)]);
  if (plan.creation !== null) found.push(["plan-creation", null]);
  const [first] = await timeline.readVisibleAfter({ occurredAtMs: 0, seq: 0 }, 1);
  const placed = await Promise.all(
    found.map(async ([card, after]) => {
      const position = after ? await timeline.readPosition(after) : undefined;
      const atMs = after === 0 ? 0 : (position?.occurredAtMs ?? Number.MAX_SAFE_INTEGER);
      return { atMs, seq: (after === 0 ? first?.seq : after) ?? null, card };
    }),
  );
  return placed
    .sort((a, b) => a.atMs - b.atMs || (a.seq ?? 0) - (b.seq ?? 0))
    .map(({ seq, card }) => ({ seq, card }));
}
