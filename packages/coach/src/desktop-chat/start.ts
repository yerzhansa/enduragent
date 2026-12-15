import { addOption } from "@enduragent/core";
import { TIMELINE_CHAT_ID } from "../coach-timeline/records.js";
import type { DesktopChatPorts } from "./ports.js";
import type { ChatSender } from "./sender.js";

export async function startDesktopChat(
  { conversation, store, now }: DesktopChatPorts,
  sender: ChatSender,
): Promise<void> {
  const { items } = await sender.settled();
  await store.run(
    "UPDATE planning_plan SET pending_check_json=NULL WHERE pending_check_json IS NOT NULL",
    [],
  );
  const decision = await conversation.getDecision();
  if (decision?.status !== "answered" || decision.continuation.status !== "pending") return;
  const { decisionId, answer, options } = decision;
  const { continuationId } = decision.continuation;
  const optionId = answer.kind === "option" ? answer.optionId : null;
  const typed = answer.kind === "custom" ? answer.text : "";
  const text = options.find(({ id }) => id === optionId)?.label ?? typed;
  if (!items.some(({ answersQuestionId }) => answersQuestionId === decisionId)) {
    const option = { questionId: decisionId, optionId, text };
    sender.save((record) => addOption(record, option, continuationId));
  }
  await conversation.completeDecisionContinuation({
    chatId: TIMELINE_CHAT_ID,
    decisionId,
    continuationId,
    turnId: continuationId,
    coachText: "",
    completedAt: new Date(now()).toISOString(),
  });
}
