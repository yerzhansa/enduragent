import {
  MAX_TIMELINE_PAGE_ENTRIES,
  type ChatQueueHold,
  type ChatState,
  type OpenQuestion,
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
import type { ChatReplies, ChatWorkouts, DesktopChatPorts } from "./ports.js";
import { planPlaces, waitingCards } from "./waiting.js";

const MIGRATION = { pending: "moving", failed: "failed", done: "ready", empty: "ready" } as const;

export type ChatStateReader = ReturnType<typeof createChatStateReader>;

export function createChatStateReader(
  ports: DesktopChatPorts,
  replies: ChatReplies,
  workouts: ChatWorkouts,
) {
  const { timeline, conversation } = ports;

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
    return { questionId, entrySeq: entry.seq, answer };
  };

  const snapshot = () => {
    const queue = ports.bundle().chatStore.getChatQueue?.(TIMELINE_CHAT_ID);
    if (queue === undefined) throw new Error("Durable chat queue storage is unavailable.");
    return queue;
  };

  const parts = {
    day: async () => ({ today: todayInTZ(ports.timezone(), new Date(ports.now())) }),
    workout: async () => ({ workout: await workouts.view() }),
    composer: async () => ({ composer: await ports.composer() }),
    "waiting-cards": async (state: ChatState) => ({
      waitingCards: await waitingCards(ports, state),
    }),

    async queue() {
      const { items, retryRequired, hold } = snapshot();
      const running = new Set(replies.running()?.messageIds);
      const claimed = new Set(retryRequired?.queuedMessageIds);
      const waiting: WaitingItem[] = [];
      for (const item of items) {
        if (claimed.has(item.queuedMessageId) || running.has(item.messageId)) continue;
        waiting.push({
          kind: "message",
          queuedMessageId: item.queuedMessageId,
          submissionId: item.submissionId,
          text: item.text,
          attachments: [...(await ports.attachments(item.messageId))],
          answersQuestionId: null,
        });
      }
      const stopped =
        retryRequired === undefined
          ? null
          : {
              turnId: retryRequired.turnId,
              messageIds: items
                .filter((item) => claimed.has(item.queuedMessageId))
                .map((item) => item.messageId),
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
      const plan = await ports.plans();
      const unfinished = [snapshot().retryRequired?.turnId ?? null, replies.waitingTurnId()];
      const running = replies.running()?.turnId ?? null;
      return { plan, planPlaces: await planPlaces(ports, plan, { running, unfinished }) };
    },
  };

  return {
    parts,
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
      const state: ChatState = {
        items: page.items,
        reachedStart: page.reachedStart,
        migration: MIGRATION[(await ports.migration()).status],
        reply: replies.running(),
        ...(await parts.day()),
        ...(await parts.queue()),
        ...(await parts.workout()),
        ...(await parts.plan()),
        ...(await parts.composer()),
        waitingCards: [],
      };
      return { ...state, ...(await parts["waiting-cards"](state)) };
    },
  };
}
