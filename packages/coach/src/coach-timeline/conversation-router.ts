import type { ModelMessage } from "ai";
import type { ConversationStorePort } from "@enduragent/core";
import type { ChatLineage } from "@enduragent/engine";
import { TIMELINE_CHAT_ID } from "./records.js";
import type { SqliteConversationStore } from "./sqlite-conversation-store.js";

type Port = ConversationStorePort;

export function routeConversationStore(jsonl: Port, timeline: SqliteConversationStore): Port {
  const isTimeline = (chatId: string): boolean => chatId === TIMELINE_CHAT_ID;
  const routed: Port = {
    hasSession: (chatId) => (isTimeline(chatId) ? timeline.hasSession() : jsonl.hasSession(chatId)),
    historyIsAppendOnly: (chatId) => isTimeline(chatId),
    load: (chatId) => (isTimeline(chatId) ? timeline.load() : jsonl.load(chatId)),
    appendTurn: (
      chatId: string,
      userContent: string,
      assistantContent: string,
      lineage: ChatLineage,
      turnId?: string,
    ) =>
      isTimeline(chatId)
        ? timeline.appendTurn(userContent, assistantContent, lineage, turnId)
        : jsonl.appendTurn(chatId, userContent, assistantContent, lineage),
    persistDecisionContext: (input) =>
      isTimeline(input.chatId) ? undefined : jsonl.persistDecisionContext(input),
    overwriteHistory: (chatId: string, messages: ModelMessage[]) =>
      isTimeline(chatId) ? timeline.overwriteHistory() : jsonl.overwriteHistory(chatId, messages),
    resetConversation: (input, options) =>
      isTimeline(input.chatId) ? undefined : jsonl.resetConversation(input, options),
    loadUnflushedResetArchive: (chatId) =>
      isTimeline(chatId) ? null : jsonl.loadUnflushedResetArchive(chatId),
    markResetArchiveFlushed: (chatId, archiveRef) =>
      isTimeline(chatId) ? undefined : jsonl.markResetArchiveFlushed(chatId, archiveRef),
    archivePreCompact: (chatId, options) =>
      isTimeline(chatId) ? undefined : jsonl.archivePreCompact(chatId, options),
    appendCompletedTurn: (input) =>
      isTimeline(input.chatId)
        ? timeline.appendTurnRecord("turn-completed", input)
        : jsonl.appendCompletedTurn(input),
    appendInterruptedTurn: (input) =>
      isTimeline(input.chatId)
        ? timeline.appendTurnRecord("turn-interrupted", input)
        : jsonl.appendInterruptedTurn?.(input),
    appendDecisionRequested: (input) =>
      isTimeline(input.decision.chatId)
        ? timeline.appendDecisionRequested(input)
        : jsonl.appendDecisionRequested(input),
    answerDecision: (input) =>
      isTimeline(input.chatId) ? timeline.answerDecision(input) : jsonl.answerDecision(input),
    skipDecision: (input) =>
      isTimeline(input.chatId) ? timeline.skipDecision(input) : jsonl.skipDecision(input),
    completeDecisionContinuation: (input) =>
      isTimeline(input.chatId)
        ? timeline.completeDecisionContinuation(input)
        : jsonl.completeDecisionContinuation(input),
    getDecision: (chatId, decisionId) =>
      isTimeline(chatId) ? timeline.getDecision(decisionId) : jsonl.getDecision(chatId, decisionId),
    getDecisionAthleteText: (chatId, decisionId) =>
      isTimeline(chatId)
        ? timeline.getDecisionAthleteText(decisionId)
        : jsonl.getDecisionAthleteText(chatId, decisionId),
    getDecisionPlanIntakePatch: (chatId, decisionId) =>
      isTimeline(chatId)
        ? timeline.getDecisionPlanIntakePatch(decisionId)
        : jsonl.getDecisionPlanIntakePatch(chatId, decisionId),
    readCurrentConversation: (chatId) =>
      isTimeline(chatId)
        ? timeline.readCurrentConversation()
        : jsonl.readCurrentConversation(chatId),
    readCurrentConversationPage: (chatId, request) =>
      isTimeline(chatId)
        ? timeline.readCurrentConversationPage(request)
        : jsonl.readCurrentConversationPage(chatId, request),
    listArchivedConversations: (chatId) => jsonl.listArchivedConversations(chatId),
    readArchivedConversationPage: (chatId, boundaryRef, request) =>
      jsonl.readArchivedConversationPage(chatId, boundaryRef, request),
    inspectArchivedConversation: (chatId, boundaryRef) =>
      jsonl.inspectArchivedConversation(chatId, boundaryRef),
    finalizeArchivedConversationDeletion: (chatId, manifest) =>
      jsonl.finalizeArchivedConversationDeletion(chatId, manifest),
    getChatQueue: (chatId) => jsonl.getChatQueue(chatId),
    enqueueChatMessage: (chatId, submissionId, text, queuedMessageId, messageId, attachmentIds) =>
      jsonl.enqueueChatMessage(
        chatId,
        submissionId,
        text,
        queuedMessageId,
        messageId,
        attachmentIds,
      ),
    removeQueuedChatMessage: (chatId, queuedMessageId) =>
      jsonl.removeQueuedChatMessage(chatId, queuedMessageId),
    claimChatQueue: (chatId, claimId, turnId, queuedMessageIds) =>
      jsonl.claimChatQueue(chatId, claimId, turnId, queuedMessageIds),
    completeChatQueueClaim: (chatId, claimId) => jsonl.completeChatQueueClaim(chatId, claimId),
    requireChatQueueRetry: (chatId, claimId) => jsonl.requireChatQueueRetry(chatId, claimId),
    retryChatQueueClaim: (chatId, claimId, turnId) =>
      jsonl.retryChatQueueClaim(chatId, claimId, turnId),
    discardChatQueueClaim: (chatId, claimId) => jsonl.discardChatQueueClaim(chatId, claimId),
    clearChatQueue: (chatId) => jsonl.clearChatQueue(chatId),
    getCompletedChatQueueClaim: (chatId) => jsonl.getCompletedChatQueueClaim(chatId),
    reconcileChatQueue: (chatId) => jsonl.reconcileChatQueue(chatId),
  };
  return Object.assign(routed, { legacy: jsonl });
}
