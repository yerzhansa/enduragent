import {
  MAX_TIMELINE_PAGE_ENTRIES,
  type ChatQueueHold,
  type ChatState,
  type ChatStatePart,
  type OpenQuestion,
  type ReplyMessage,
  type SendingState,
  type TimelinePageItem,
  type WaitingItem,
} from "@enduragent/coach-contract";
import { addCivilDays, dayStartInTZ, todayInTZ } from "@enduragent/engine/sport";
import {
  decisionEntryId,
  retriedTurnSeqs,
  TIMELINE_CHAT_ID,
  turnAttempts,
} from "../coach-timeline/records.js";
import { itemOf, readTimelinePage } from "../coach-timeline/timeline-page.js";
import { chatPlan } from "./plan.js";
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

export type ChatStateReader = ReturnType<typeof createChatStateReader>;

export function createChatStateReader(
  ports: DesktopChatPorts,
  replies: ChatReplies,
  workouts: ChatWorkouts,
  failed: (error: unknown) => void,
) {
  const { timeline, conversation } = ports;
  const reported = new Set<ChatStatePart>();

  const sending = async (hold: ChatQueueHold | undefined): Promise<SendingState> => {
    const access = ports.aiAccess();
    if (!access.configured()) return { kind: "no-ai" };
    if (hold?.kind === "ai-failed" && hold.access === access.identity?.()?.access) {
      return { kind: "ai-refused", failure: hold.errorKind, provider: hold.provider };
    }
    const spend = await ports.bundle().spendMeter.getSpendSummary();
    const capReachedUsd = spend.capStatus === "reached" ? spend.dailyCapUsd : null;
    if (capReachedUsd === null || spend.capMode === "warn") return { kind: "ready", capReachedUsd };
    const opensAt = dayStartInTZ(addCivilDays(spend.localDate, 1), spend.timezone);
    return { kind: "spend-cap", capUsd: capReachedUsd, opensAt: new Date(opensAt).toISOString() };
  };

  const question = async (waiting: readonly WaitingItem[]): Promise<OpenQuestion | null> => {
    const decision = await conversation.getDecision();
    const continues = decision?.status === "answered" && decision.continuation.status === "pending";
    if (decision === null || (decision.status !== "unanswered" && !continues)) return null;
    const questionId = decision.decisionId;
    const entry = await timeline.readEntry(decisionEntryId(questionId, "requested"));
    if (entry === undefined) return null;
    const typed = waiting.some(
      (item) => item.kind === "message" && item.answersQuestionId === questionId,
    );
    const answer = continues ? "option-waiting" : typed ? "message-waiting" : "open";
    const optionId =
      continues && decision.answer.kind === "option" ? decision.answer.optionId : null;
    return { questionId, entrySeq: entry.seq, answer, optionId };
  };

  const snapshot = () => {
    const queue = ports.bundle().chatStore.getChatQueue?.(TIMELINE_CHAT_ID);
    if (queue === undefined) throw new Error("Durable chat queue storage is unavailable.");
    return queue;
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
      const { items, retryRequired, hold } = snapshot();
      const running = new Set(replies.running()?.messages.map(({ messageId }) => messageId));
      const claimed = new Set(retryRequired?.queuedMessageIds);
      const waiting: WaitingItem[] = [];
      const messages: ReplyMessage[] = [];
      for (const { queuedMessageId, messageId, submissionId, text } of items) {
        if (running.has(messageId)) continue;
        const attachments = [...(await ports.attachments(messageId))];
        if (claimed.has(queuedMessageId)) messages.push({ messageId, text, attachments });
        else {
          const answersQuestionId = null;
          waiting.push({ kind: "message", submissionId, text, attachments, answersQuestionId });
        }
      }
      const stopped =
        retryRequired === undefined
          ? null
          : {
              turnId: retryRequired.turnId,
              messages,
              reason: replies.stopReason(retryRequired.turnId),
            };
      return {
        waiting,
        stopped,
        sending: await sending(hold),
        question: await question(waiting),
      };
    },

    async plan() {
      const list = await ports.plans();
      const unfinished = [snapshot().retryRequired?.turnId ?? null, replies.waitingTurnId()];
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
