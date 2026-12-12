import type { ChatAttachmentReference, CoachOperations } from "@enduragent/coach-contract";
import type { ChatAttachmentTurnPort } from "@enduragent/engine";
import type { ChatAttachmentRepository } from "@enduragent/kernel/store";
import type { ActivityAttachmentOperations } from "../activity-attachment-operations.js";
import type { AttachmentComposerOperations } from "../attachment-composer-operations.js";
import type { AttachmentObservation } from "../attachment-observability.js";
import type { DocumentMediaAttachmentOperations } from "../document-media-attachment-operations.js";
import type { WorkoutAttachmentOperations } from "../workout-attachment-operations.js";

export interface ChatAttachmentTurnsInput {
  readonly repository: ChatAttachmentRepository;
  readonly activities: ActivityAttachmentOperations;
  readonly documents: DocumentMediaAttachmentOperations;
  readonly workouts: WorkoutAttachmentOperations;
  readonly observe: (observation: AttachmentObservation) => void;
  readonly now: () => number;
}

export function createChatAttachmentTurns(input: ChatAttachmentTurnsInput): ChatAttachmentTurnPort {
  const { repository, activities, documents, workouts, observe, now } = input;
  return {
    acceptQueuedMessage: async (request) => {
      await repository.linkMessage({
        conversationId: request.chatId,
        messageId: request.messageId,
        attachmentIds: request.attachmentIds,
        createdAtMs: now(),
      });
    },
    prepareQueuedTurn: async (request) => {
      const importStartedAt = now();
      let activity: Awaited<ReturnType<typeof activities.turnPort.prepareQueuedTurn>>;
      try {
        activity = await activities.turnPort.prepareQueuedTurn(request);
        if (activity.activities.length > 0) {
          observe({
            operation: "import",
            kind: "activity",
            result: "succeeded",
            durationMs: now() - importStartedAt,
            count: activity.activities.length,
          });
        }
      } catch (error) {
        observe({
          operation: "import",
          kind: "activity",
          result: "failed",
          durationMs: now() - importStartedAt,
        });
        throw error;
      }
      const documentMedia = await documents.prepareLinkedTurn(request);
      const workout = await workouts.prepareLinkedTurn(request);
      const attachmentContext = [documentMedia.attachmentContext, workout.attachmentContext]
        .filter((value): value is string => value !== undefined)
        .join("\n");
      const untrustedAttachmentText = [
        documentMedia.untrustedAttachmentText,
        workout.untrustedAttachmentText,
      ]
        .filter((value): value is string => value !== undefined)
        .join("\n");
      const attachments: ChatAttachmentReference[] = [];
      for (const message of request.messages) {
        for (const attachment of await repository.listMessageAttachments(message.messageId)) {
          attachments.push({
            attachmentId: attachment.id,
            displayName: attachment.display_name,
            kind: attachment.kind,
            extension: attachment.extension as ChatAttachmentReference["extension"],
          });
        }
      }
      return {
        ...activity,
        attachments,
        nativeMedia: documentMedia.nativeMedia,
        ...(attachmentContext.length === 0 ? {} : { attachmentContext }),
        ...(untrustedAttachmentText.length === 0 ? {} : { untrustedAttachmentText }),
      };
    },
    completeQueuedTurn: async (request) => {
      await activities.turnPort.completeQueuedTurn(request);
      await documents.completeLinkedTurn(request);
      await workouts.completeLinkedTurn(request);
    },
  };
}

export type ChatComposerOperations = Pick<
  CoachOperations,
  | "getChatAttachmentComposer"
  | "saveChatAttachmentDraftText"
  | "removeChatAttachment"
  | "retryChatAttachment"
  | "selectChatAttachmentWorkout"
  | "clearChatAttachmentDraft"
>;

export function chatComposerOperations(
  composer: AttachmentComposerOperations,
): ChatComposerOperations {
  return {
    getChatAttachmentComposer: (request) => composer.read(request.chatId),
    saveChatAttachmentDraftText: (request) => composer.saveText(request.chatId, request.text),
    removeChatAttachment: (request) => composer.remove(request.chatId, request.attachmentId),
    retryChatAttachment: (request) => composer.retry(request.chatId, request.attachmentId),
    selectChatAttachmentWorkout: (request) =>
      composer.selectWorkout(request.chatId, request.attachmentId, request.workoutId),
    clearChatAttachmentDraft: (request) => composer.clear(request.chatId),
  };
}
