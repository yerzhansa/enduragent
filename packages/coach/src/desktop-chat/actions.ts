import {
  chatTextBytes,
  MAX_CHAT_TURN_TEXT_BYTES,
  type ChatActParams,
  type ChatActResult,
} from "@enduragent/coach-contract";
import {
  acceptMessage,
  addOption,
  isAccepted,
  removeMessage,
  waitAgain,
  waitingItems,
  withoutClaim,
  withoutItem,
  type ChatQueueRecord,
} from "@enduragent/core";
import { TIMELINE_CHAT_ID } from "../coach-timeline/records.js";
import type { DesktopChatPorts } from "./ports.js";
import type { ChatSender } from "./sender.js";
import { chatQueue } from "./state.js";
import type { WorkoutCard } from "./workout-card.js";

type Action<K extends ChatActParams["action"]["kind"]> = Extract<
  ChatActParams["action"],
  { readonly kind: K }
>;

const ACCEPTED = { status: "accepted" } as const;
const TOO_LONG = { status: "refused", reason: "too-long" } as const;
const GONE = { status: "refused", reason: "gone" } as const;
const FAILED = { status: "refused", reason: "failed" } as const;
const NO_AI = { status: "refused", reason: "no-ai" } as const;

export function createChatActions(
  ports: DesktopChatPorts,
  sender: ChatSender,
  workouts: WorkoutCard,
  failed: (error: unknown) => void,
): (request: ChatActParams) => Promise<ChatActResult> {
  const { conversation } = ports;
  const chatId = TIMELINE_CHAT_ID;

  const save = async (change: (record: ChatQueueRecord) => ChatQueueRecord) => {
    const before = chatQueue(ports);
    if (before.claim !== undefined && change(before).claim === undefined) {
      await sender.turnEnded(before.claim.turnId, "discarded");
    }
    sender.save(change);
    return ACCEPTED;
  };
  const answerOf = ({ items }: ChatQueueRecord, questionId: string) =>
    items.find(({ answersQuestionId }) => answersQuestionId === questionId);

  const send = async (message: Action<"send">, record: ChatQueueRecord): Promise<ChatActResult> => {
    const { submissionId, text, attachmentIds, seenQuestionId } = message;
    if (isAccepted(record, submissionId)) return ACCEPTED;
    if (chatTextBytes(text) > MAX_CHAT_TURN_TEXT_BYTES) return TOO_LONG;
    if (attachmentIds.length > 0) {
      await ports.linkAttachments({ chatId, messageId: submissionId, attachmentIds });
      ports.signals.changed({ kind: "composer" });
    }
    const answers =
      seenQuestionId !== null &&
      answerOf(record, seenQuestionId) === undefined &&
      (await conversation.getDecision(seenQuestionId))?.status === "unanswered";
    const answersQuestionId = answers ? seenQuestionId : null;
    const item = { submissionId, text, attachmentIds, answersQuestionId };
    return save((current) => acceptMessage(current, item));
  };

  const answerOption = async (
    { questionId, optionId }: Action<"answer-option">,
    record: ChatQueueRecord,
  ): Promise<ChatActResult> => {
    if (!ports.aiAccess().configured()) return NO_AI;
    const given = answerOf(record, questionId);
    if (given !== undefined) return given.optionId === optionId ? ACCEPTED : GONE;
    const decision = await conversation.getDecision(questionId);
    const option = decision?.options.find(({ id }) => id === optionId);
    if (decision?.status !== "unanswered" || option === undefined) return GONE;
    return save((current) => addOption(current, { questionId, optionId, text: option.label }));
  };

  const skip = async (
    { questionId }: Action<"skip-question">,
    record: ChatQueueRecord,
  ): Promise<ChatActResult> => {
    const given = answerOf(record, questionId);
    const waits = given?.kind === "option" && waitingItems(record).includes(given);
    const status = (await conversation.getDecision(questionId))?.status;
    if (status === "skipped") return ACCEPTED;
    if (!waits && (given !== undefined || status !== "unanswered")) return GONE;
    if (waits) await save((current) => withoutItem(current, given.submissionId));
    const skippedAt = new Date(ports.now()).toISOString();
    await conversation.skipDecision({ chatId, decisionId: questionId, skippedAt });
    return ACCEPTED;
  };

  const remove = async (
    { submissionId }: Action<"remove">,
    record: ChatQueueRecord,
  ): Promise<ChatActResult> => {
    if (removeMessage(record, submissionId) === null) return GONE;
    return save((current) => removeMessage(current, submissionId) ?? current);
  };

  const isStopped = ({ claim }: ChatQueueRecord, turnId: string) =>
    claim?.turnId === turnId && claim.status === "retry-required";

  const retry = async (turnId: string): Promise<ChatActResult> => {
    const wasUnsaved = conversation.unsavedReply(turnId) !== null;
    const record = await sender.settled();
    if (conversation.unsavedReply(turnId) !== null) return FAILED;
    if (wasUnsaved) return ACCEPTED;
    if (!isStopped(record, turnId)) return GONE;
    return ports.aiAccess().configured() ? save((current) => waitAgain(current)) : NO_AI;
  };

  const discard = async (turnId: string, record: ChatQueueRecord): Promise<ChatActResult> => {
    if (!isStopped(record, turnId)) return GONE;
    const discarded = await save(withoutClaim);
    conversation.dropUnsavedReply();
    return discarded;
  };

  const held = (work: (record: ChatQueueRecord) => Promise<ChatActResult>) =>
    sender.hold(async () => work(await sender.settled()));

  const act = async (action: ChatActParams["action"]): Promise<ChatActResult> => {
    switch (action.kind) {
      case "send":
        return held((record) => send(action, record));
      case "remove":
        return held((record) => remove(action, record));
      case "answer-option":
        return held((record) => answerOption(action, record));
      case "skip-question":
        return held((record) => skip(action, record));
      case "retry":
        return sender.hold(() => retry(action.turnId));
      case "discard":
        return held((record) => discard(action.turnId, record));
      case "stop":
        return sender.stop(action.turnId);
      case "workout":
        return workouts.press(action);
      case "recheck-ai":
        await ports.aiCheck?.run("again");
        await sender.recheck();
        return ACCEPTED;
      case "free-coach":
        return (await ports.freeCoach?.act(action.event)) ?? FAILED;
    }
  };

  return async ({ action }) => {
    try {
      return await act(action);
    } catch (error) {
      failed(error);
      return FAILED;
    }
  };
}
