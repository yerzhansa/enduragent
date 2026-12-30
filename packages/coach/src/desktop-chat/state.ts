import {
  FREE_COACH_PROVIDER,
  MAX_TIMELINE_PAGE_ENTRIES,
  type ChatQueueHold,
  type ChatState,
  type ChatStatePart,
  type OpenQuestion,
  type ReplyMessage,
  type SendingState,
  type StoppedReply,
  type TimelinePageItem,
  type WaitingItem,
} from "@enduragent/coach-contract";
import {
  claimedItems,
  waitingItems,
  type ChatQueueItem,
  type ChatQueueRecord,
  type ReplyEnd,
} from "@enduragent/core";
import { addCivilDays, dayStartInTZ, todayInTZ } from "@enduragent/engine/sport";
import {
  decisionEntryId,
  hasCoachText,
  retriedTurnSeqs,
  TIMELINE_CHAT_ID,
  turnAttempts,
} from "../coach-timeline/records.js";
import { readSpendCap } from "../coach-engine-adapter.js";
import { itemOf, readTimelinePage } from "../coach-timeline/timeline-page.js";
import { chatPlan, withoutCalendarConfirms } from "./plan.js";
import type { ChatReplies, ChatWorkouts, DesktopChatPorts } from "./ports.js";
import { planPlaces, waitingCards } from "./waiting.js";

const COMPOSER_LIMIT_MS = 500;
const STATE_LIMIT_BYTES = 1_000_000;
const PARTS = ["queue", "workout", "plan", "composer", "waiting-cards"] as const;
const NOTHING_READ = {
  waiting: [],
  stopped: null,
  sending: { kind: "ready", capReachedUsd: null },
  question: null,
  workout: null,
  plan: null,
  planPlaces: [],
  composer: null,
  waitingCards: [],
  unread: [],
} satisfies Partial<ChatState>;

const MIGRATION = { pending: "moving", failed: "failed", done: "ready", empty: "ready" } as const;

export const chatQueue = ({ bundle }: Pick<DesktopChatPorts, "bundle">): ChatQueueRecord =>
  bundle().chatStore.readChatQueue(TIMELINE_CHAT_ID);

export function messagesOfReply(
  ports: Pick<DesktopChatPorts, "attachments">,
  items: readonly ChatQueueItem[],
): Promise<ReplyMessage[]> {
  return Promise.all(
    items
      .filter(({ kind }) => kind !== "option")
      .map(async ({ messageId, text }) => {
        return { messageId, text, attachments: [...(await ports.attachments(messageId))] };
      }),
  );
}

export async function sendingState(
  ports: Pick<DesktopChatPorts, "aiAccess" | "bundle" | "freeCoach" | "aiCheck">,
  hold: ChatQueueHold | undefined,
): Promise<SendingState> {
  const access = ports.aiAccess();
  if (!access.configured()) return { kind: "no-ai" };
  if (hold?.kind === "ai-failed" && hold.access === access.identity?.()?.access) {
    return { kind: "ai-refused", failure: hold.errorKind, provider: hold.provider };
  }
  const checked = ports.aiCheck?.blockedHold() ?? null;
  const route = access.identity?.() ?? null;
  if (checked !== null && route !== null) {
    return { kind: "ai-refused", failure: checked, provider: route.provider };
  }
  const blocked = ports.freeCoach?.blockedHold() ?? null;
  if (blocked !== null) {
    return { kind: "ai-refused", failure: blocked, provider: FREE_COACH_PROVIDER };
  }
  const reading = await readSpendCap(ports.bundle().spendMeter);
  if (reading.kind === "unreadable" || reading.summary.capStatus !== "reached") {
    return { kind: "ready", capReachedUsd: null };
  }
  const { capMode, dailyCapUsd: capReachedUsd, localDate, timezone } = reading.summary;
  if (capMode === "warn") return { kind: "ready", capReachedUsd };
  const opensAt = dayStartInTZ(addCivilDays(localDate, 1), timezone);
  return { kind: "spend-cap", capUsd: capReachedUsd, opensAt: new Date(opensAt).toISOString() };
}

const REASON_AFTER_RESTART = {
  stopped: "stopped",
  cut: "reply-cut",
  failed: "unknown",
} as const satisfies Record<ReplyEnd, StoppedReply["reason"]>;

const reasonAfterRestart = (ended: ReplyEnd | undefined): StoppedReply["reason"] =>
  ended === undefined ? "app-closed" : REASON_AFTER_RESTART[ended];

export type ChatStateReader = ReturnType<typeof createChatStateReader>;

export function createChatStateReader(
  ports: DesktopChatPorts,
  replies: ChatReplies,
  workouts: ChatWorkouts,
  failed: (error: unknown) => void,
) {
  const { timeline, conversation } = ports;
  const reported = new Set<ChatStatePart>();

  const question = async (
    { items }: ChatQueueRecord,
    waiting: readonly ChatQueueItem[],
  ): Promise<OpenQuestion | null> => {
    const option = waiting.find(({ kind }) => kind === "option");
    const decision = await conversation.getDecision(option?.answersQuestionId);
    if (decision === null || (option === undefined && decision.status !== "unanswered"))
      return null;
    const questionId = decision.decisionId;
    const entry = await timeline.readEntry(decisionEntryId(questionId, "requested"));
    if (entry === undefined) return null;
    const typed = items.some(({ answersQuestionId }) => answersQuestionId === questionId);
    const answer = option !== undefined ? "option-waiting" : typed ? "message-waiting" : "open";
    return { questionId, entrySeq: entry.seq, answer, optionId: option?.optionId ?? null };
  };

  const stoppedReply = async (record: ChatQueueRecord): Promise<StoppedReply | null> => {
    const { claim } = record;
    if (claim === undefined || claim.status === "waiting") return null;
    const { turnId } = claim;
    const isSaved = conversation.terminalTurnIdSet().has(turnId);
    if (isSaved || turnId === replies.running()?.turnId) return null;
    const messages = await messagesOfReply(ports, claimedItems(record));
    const unsaved = conversation.unsavedReply(turnId);
    if (unsaved !== null) return { turnId, messages, text: unsaved, reason: "not-saved" };
    const { ended, saved } = claim;
    const partWritten =
      ended === undefined
        ? (await turnAttempts(timeline, turnId)).some(hasCoachText)
        : ended === "cut";
    return {
      turnId,
      messages,
      text: "",
      reason: replies.stopReason(turnId) ?? reasonAfterRestart(ended),
      ...(partWritten ? { partWritten } : {}),
      ...(saved === undefined ? {} : { savedNote: true }),
    };
  };

  const parts = {
    day: async () => ({ today: todayInTZ(ports.timezone(), new Date(ports.now())) }),
    workout: async () => ({ workout: await workouts.view() }),
    composer: async () => ({
      composer: await ports.composer(AbortSignal.timeout(COMPOSER_LIMIT_MS)),
    }),
    "waiting-cards": async (state: ChatState) => ({
      waitingCards: await waitingCards(ports, state),
    }),

    async queue() {
      const record = chatQueue(ports);
      const { hold } = record;
      const items = waitingItems(record);
      const waiting = await Promise.all(
        items.map(async (item): Promise<WaitingItem> => {
          const { kind, answersQuestionId = null, submissionId, messageId, text } = item;
          if (kind === "option") return { kind, questionId: answersQuestionId ?? "" };
          const attachments = [...(await ports.attachments(messageId))];
          return { kind: "message", submissionId, text, attachments, answersQuestionId };
        }),
      );
      return {
        waiting,
        stopped: await stoppedReply(record),
        sending: await sendingState(ports, hold),
        question: await question(record, items),
        aiCheck: ports.aiCheck?.view() ?? null,
      };
    },

    async plan() {
      const list = withoutCalendarConfirms(await ports.plans());
      const unfinished = [chatQueue(ports).claim?.turnId ?? null];
      const running = replies.running()?.turnId ?? null;
      const places = await planPlaces(ports, list, { running, unfinished });
      return { plan: chatPlan(list), planPlaces: places };
    },
  };

  const readPart = async (
    kind: ChatStatePart,
    state: ChatState,
  ): Promise<Partial<ChatState> & Pick<ChatState, "unread">> => {
    try {
      const unread = state.unread.filter((part) => part !== kind);
      if (kind === "waiting-cards" && unread.some((part) => part !== "composer")) unread.push(kind);
      const value = { ...(await parts[kind](state)), unread };
      const bytes = Buffer.byteLength(JSON.stringify({ ...state, ...value }));
      if (bytes > STATE_LIMIT_BYTES) {
        throw new Error(`The state of the Chat is too large with ${kind}: ${bytes} bytes.`);
      }
      reported.delete(kind);
      return value;
    } catch (error) {
      if (!reported.has(kind)) failed(error);
      reported.add(kind);
      return { unread: [...new Set(state.unread).add(kind)] };
    }
  };

  return {
    readPart,
    reply: replies.running,
    freeCoach: () => ports.freeCoach?.view(),

    async items(seq: number): Promise<TimelinePageItem[]> {
      const [saved] = await timeline.readEntriesInRange(seq, seq);
      if (saved === undefined) return [];
      const isTurn = saved.kind === "turn" || saved.kind === "turn-interrupted";
      const { turnId } = JSON.parse(saved.displayJson) as { readonly turnId: string };
      const entries = isTurn ? await turnAttempts(timeline, turnId) : [saved];
      const retried = await retriedTurnSeqs(timeline, entries);
      return entries.map((entry) => itemOf(entry, [], retried.has(entry.seq)));
    },

    async everything(): Promise<ChatState> {
      const page = await readTimelinePage(timeline, {
        anchor: { kind: "latest" },
        limit: MAX_TIMELINE_PAGE_ENTRIES,
      });
      if (page.status !== "page") throw new Error("The newest messages could not be read.");
      let state: ChatState = {
        ...NOTHING_READ,
        items: page.items,
        reachedStart: page.reachedStart,
        migration: MIGRATION[(await ports.migration()).status],
        reply: replies.running(),
        ...(await parts.day()),
        ...(ports.freeCoach === undefined ? {} : { freeCoach: ports.freeCoach.view() }),
      };
      const bytes = Buffer.byteLength(JSON.stringify(state));
      if (bytes > STATE_LIMIT_BYTES) {
        throw new Error(`The state of the Chat is too large: ${bytes} bytes.`);
      }
      for (const kind of PARTS) state = { ...state, ...(await readPart(kind, state)) };
      return state;
    },
  };
}
