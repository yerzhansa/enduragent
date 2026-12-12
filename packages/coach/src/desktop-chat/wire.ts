import { randomUUID } from "node:crypto";
import type {
  ChatActParams,
  ChatActResult,
  ChatAttachmentReference,
  CoachOperations,
} from "@enduragent/coach-contract";
import type { ChatAttachmentTurnPort, PlanCreationPort } from "@enduragent/engine";
import { addCivilDays, dayStartInTZ, todayInTZ } from "@enduragent/engine/sport";
import type { ChatAttachmentRepository } from "@enduragent/kernel/store";
import type { ActivityAttachmentOperations } from "../activity-attachment-operations.js";
import type { AttachmentComposerOperations } from "../attachment-composer-operations.js";
import type { AttachmentObservation } from "../attachment-observability.js";
import type { DocumentMediaAttachmentOperations } from "../document-media-attachment-operations.js";
import type { WorkoutAttachmentOperations } from "../workout-attachment-operations.js";
import { createChatFeed, type ChatFeed } from "./feed.js";
import type { ChatPart, ChatSignals, DesktopChatPorts } from "./ports.js";
import { createChatStateReader } from "./state.js";

export async function attachmentsOfMessage(
  repository: ChatAttachmentRepository,
  messageId: string,
): Promise<ChatAttachmentReference[]> {
  return (await repository.listMessageAttachments(messageId)).map((attachment) => ({
    attachmentId: attachment.id,
    displayName: attachment.display_name,
    kind: attachment.kind,
    extension: attachment.extension as ChatAttachmentReference["extension"],
  }));
}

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
      const attachments = await Promise.all(
        request.messages.map(({ messageId }) => attachmentsOfMessage(repository, messageId)),
      );
      return {
        ...activity,
        attachments: attachments.flat(),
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

export function chatComposerOperations(composer: AttachmentComposerOperations) {
  return {
    getChatAttachmentComposer: (request) => composer.read(request.chatId),
    saveChatAttachmentDraftText: (request) => composer.saveText(request.chatId, request.text),
    removeChatAttachment: (request) => composer.remove(request.chatId, request.attachmentId),
    retryChatAttachment: (request) => composer.retry(request.chatId, request.attachmentId),
    selectChatAttachmentWorkout: (request) =>
      composer.selectWorkout(request.chatId, request.attachmentId, request.workoutId),
    clearChatAttachmentDraft: (request) => composer.clear(request.chatId),
  } satisfies Partial<CoachOperations>;
}

export function createChatSignals(): ChatSignals {
  const listeners = new Set<(part: ChatPart) => void>();
  return {
    changed: (part) => listeners.forEach((listener) => listener(part)),
    listen: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function signalledPlanCreation(
  port: PlanCreationPort,
  signals: ChatSignals,
): PlanCreationPort {
  const signalAfter = async <T>(saved: Promise<T>): Promise<T> => {
    const result = await saved;
    signals.changed({ kind: "rest" });
    return result;
  };
  return {
    open: () => signalAfter(port.open()),
    change: (change) => signalAfter(port.change(change)),
  };
}

function signalEachMidnight(ports: Pick<DesktopChatPorts, "signals" | "timezone" | "now">) {
  let timer: ReturnType<typeof setTimeout>;
  const wait = () => {
    const [now, timezone] = [ports.now(), ports.timezone()];
    const tomorrow = addCivilDays(todayInTZ(timezone, new Date(now)), 1);
    timer = setTimeout(
      () => {
        ports.signals.changed({ kind: "rest" });
        wait();
      },
      dayStartInTZ(tomorrow, timezone) - now,
    );
  };
  wait();
  return () => clearTimeout(timer);
}

export interface DesktopChat extends ChatFeed {
  act(request: ChatActParams): Promise<ChatActResult>;
  changed(part: "composer" | "rest"): void;
}

export function createDesktopChat(
  ports: DesktopChatPorts,
  failed: (error: unknown) => void,
): DesktopChat {
  const reader = createChatStateReader(
    ports,
    { running: () => null, stopReason: () => "app-closed", waitingTurnId: () => null },
    { view: async () => null },
  );
  const feed = createChatFeed({ reader, signals: ports.signals, epoch: randomUUID(), failed });
  const stopMidnight = signalEachMidnight(ports);
  return {
    ...feed,
    close() {
      stopMidnight();
      feed.close();
    },
    act: async () => ({ status: "refused", reason: "failed" }),
    changed: (kind) => ports.signals.changed({ kind }),
  };
}
