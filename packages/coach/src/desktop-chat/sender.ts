import { randomUUID } from "node:crypto";
import type {
  AgentErrorKind,
  ChatActResult,
  RunningReply,
  StoppedReply,
  TurnEvent,
} from "@enduragent/coach-contract";
import {
  claimedItems,
  claimNext,
  waitAgain,
  withoutHold,
  withReplyEnd,
  withSavedNote,
  type ChatQueueItem,
  type ChatQueueRecord,
} from "@enduragent/core";
import { decisionConsequence, type ChatSenderPort, type ClaimedTurn } from "@enduragent/engine";
import { TIMELINE_CHAT_ID } from "../coach-timeline/records.js";
import type { ChatReplies, DesktopChatPorts } from "./ports.js";
import { chatQueue, messagesOfReply, sendingState } from "./state.js";
import type { WorkoutCard } from "./workout-card.js";

const RECHECK_MS = 30 * 60_000;
const CHAT = { chatId: TIMELINE_CHAT_ID };

export interface ChatSender extends ChatReplies {
  readonly enginePort: ChatSenderPort;
  wake(): void;
  recheck(): Promise<void>;
  hold<T>(work: () => Promise<T>): Promise<T>;
  settled(): Promise<ChatQueueRecord>;
  save(change: (record: ChatQueueRecord) => ChatQueueRecord): void;
  turnEnded: WorkoutCard["turnEnded"];
  stop(turnId: string): Promise<ChatActResult>;
  open(failed: (error: unknown) => void): () => void;
}

function activityOf(toolName: string): RunningReply["activity"] {
  if (toolName === "request_plan_change") return "checking-plan";
  return toolName.endsWith("_workout_changes") ? "preparing-workout" : "reading-data";
}

export function createChatSender(ports: () => DesktopChatPorts, workouts: WorkoutCard): ChatSender {
  let reply: RunningReply | null = null;
  let started: ClaimedTurn["started"] = "new";
  let ended: Pick<StoppedReply, "turnId" | "reason"> | null = null;
  let tail: Promise<unknown> = Promise.resolve();
  let stopping = false;
  let waking = false;
  let closed = false;
  let failed: (error: unknown) => void = () => undefined;

  const hold = <T>(work: () => Promise<T>): Promise<T> => {
    const held = tail.then(work);
    tail = Promise.allSettled([held]);
    return held;
  };
  const update = (change: (record: ChatQueueRecord) => ChatQueueRecord) =>
    ports().bundle().chatStore.updateChatQueue(TIMELINE_CHAT_ID, change);
  const save: ChatSender["save"] = (change) => {
    update(change);
    ports().signals.changed({ kind: "rest" });
  };
  const turnEnded: WorkoutCard["turnEnded"] = (turnId, outcome) =>
    workouts.turnEnded(turnId, outcome).catch(failed);
  const show = (next: RunningReply | null) => {
    reply = next;
    ports().signals.changed({ kind: "reply" });
  };

  const closeClaim = async () => {
    const { bundle, conversation, signals } = ports();
    const { claim } = chatQueue(ports());
    if (claim === undefined) return;
    const saved = await conversation.saveAgain(claim.turnId).catch((error: unknown) => {
      failed(error);
      return false;
    });
    await bundle().engine.getChatQueue?.(CHAT);
    if (saved) signals.changed({ kind: "rest" });
  };
  const settled = async () => {
    if (reply === null) await closeClaim();
    return chatQueue(ports());
  };

  const keep = (change: (record: ChatQueueRecord) => ChatQueueRecord) => {
    try {
      update(change);
    } catch (error) {
      failed(error);
    }
  };
  const end = (turnId: string, reason: AgentErrorKind | "stopped") => {
    ended = { turnId, reason };
    ports().aiCheck?.failed(reason);
    const wrote = reason === "reply-cut" || /\S/u.test(reply?.text ?? "");
    const kept = reason === "stopped" ? "stopped" : wrote ? "cut" : "failed";
    keep((record) => withReplyEnd(record, turnId, kept));
  };

  const onEvent = (event: TurnEvent) => {
    if (reply?.turnId !== event.turnId) return;
    const { turnId } = reply;
    if (event.type === "error") end(turnId, event.kind);
    if (event.type === "interrupted") end(turnId, "stopped");
    if (event.type === "tool-start") show({ ...reply, activity: activityOf(event.toolName) });
    if (event.type === "tool-end") show({ ...reply, activity: "thinking" });
    if (event.type === "text_delta") show({ ...reply, text: reply.text + event.delta });
    if (event.type === "text-reset") show({ ...reply, text: "" });
  };

  const answerQuestion = async (turnId: string, items: readonly ChatQueueItem[]) => {
    const { conversation, now } = ports();
    const item = items.find(({ answersQuestionId }) => answersQuestionId !== undefined);
    const decision = item && (await conversation.getDecision(item.answersQuestionId));
    if (decision?.status !== "unanswered") return;
    const answer = item?.optionId
      ? ({ kind: "option", optionId: item.optionId } as const)
      : ({ kind: "message", messageId: item?.messageId ?? turnId } as const);
    await conversation.answerDecision({
      ...CHAT,
      decisionId: decision.decisionId,
      answer,
      consequence: decisionConsequence(decision, answer),
      continuationId: turnId,
      turnId,
      answeredAt: new Date(now()).toISOString(),
    });
  };

  const run = async (turnId: string, items: readonly ChatQueueItem[]) => {
    const { invocations, recorded, engine } = ports();
    try {
      const result = await invocations.invoke({ key: TIMELINE_CHAT_ID }, async () => {
        await answerQuestion(turnId, items);
        return recorded(engine).resumeChatQueue?.(CHAT, onEvent);
      });
      if (result?.refusal !== undefined) save((record) => waitAgain(record));
      else if (ended === null) ports().aiCheck?.replied();
    } catch (error) {
      if (ended === null) {
        end(turnId, "unknown");
        failed(error);
      }
    }
    await hold(() => closeClaim().finally(() => show(null))).catch(failed);
    wake();
  };

  const startNext = async () => {
    const chat = ports();
    if (reply !== null) return;
    const record = await settled();
    const { claim } = record;
    if (record.items.length === 0 || claim?.status === "retry-required") return;
    if ((await sendingState(chat, record.hold)).kind !== "ready") return;
    const next = claimNext(record, claim?.turnId ?? randomUUID());
    const turnId = next.claim?.turnId ?? "";
    const items = claimedItems(next);
    const messages = await messagesOfReply(chat, items);
    if (closed || !chat.invocations.canAdmit()) return;
    started = claim === undefined ? "new" : claim.refused === true ? "after-refusal" : "again";
    ended = null;
    stopping = false;
    update(() => next);
    show({ turnId, messages, text: "", activity: "thinking", stopError: false });
    void run(turnId, items).catch(failed);
  };
  const wake = () => {
    if (waking || closed) return;
    waking = true;
    hold(() => {
      waking = false;
      return startNext();
    }).catch(failed);
  };
  const recheck = () => hold(async () => save(withoutHold));

  return {
    enginePort: {
      ...CHAT,
      claimed() {
        const record = chatQueue(ports());
        if (record.claim?.status !== "claimed") return null;
        const messages = claimedItems(record);
        const { saved: savedBefore = [], ...claim } = record.claim;
        const isOption = messages[0]?.kind === "option";
        return { ...claim, savedBefore, started, messages, isOption };
      },
      noteSaved: (claimId, note) => keep((record) => withSavedNote(record, claimId, note)),
      refused: (_claimId, refusal) => save((record) => waitAgain(record, refusal)),
      turnStored: (turnId) => turnEnded(turnId, "stored"),
    },
    running: () => reply,
    stopReason: (turnId) => (ended?.turnId === turnId ? ended.reason : null),
    wake,
    recheck,
    hold,
    settled,
    save,
    turnEnded,
    async stop(turnId) {
      if (reply?.turnId !== turnId) return { status: "refused", reason: "gone" };
      const { engine } = ports().bundle();
      let stopped = false;
      try {
        stopped = (await engine.stopChat?.({ ...CHAT, turnId }))?.stopped === true;
      } catch (error) {
        failed(error);
      }
      if (reply?.turnId !== turnId) return { status: "refused", reason: "gone" };
      stopping ||= stopped;
      show({ ...reply, stopError: !stopping });
      return stopping ? { status: "accepted" } : { status: "refused", reason: "stop-failed" };
    },
    open(report) {
      failed = report;
      const stopListening = ports().signals.listen((part) => {
        if (part.kind === "rest") wake();
      });
      const timer = setInterval(() => void recheck().catch(failed), RECHECK_MS);
      return () => {
        closed = true;
        clearInterval(timer);
        stopListening();
      };
    },
  };
}
