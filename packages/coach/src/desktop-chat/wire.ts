import { randomUUID } from "node:crypto";
import { join } from "node:path";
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
import { TIMELINE_CHAT_ID } from "../coach-timeline/records.js";
import type { DocumentMediaAttachmentOperations } from "../document-media-attachment-operations.js";
import type { WorkoutAttachmentOperations } from "../workout-attachment-operations.js";
import { lateFreeCoachPort, openFreeCoach } from "../free-coach/wire.js";
import type { FreeCoachService } from "../free-coach/service.js";
import { createChatActions } from "./actions.js";
import { createAiCheck } from "./ai-check.js";
import { joinEnginePorts, type ChatEnginePorts } from "./engine-ports.js";
import { createChatFeed, type ChatFeed } from "./feed.js";
import { createChatHistoryGuard } from "./history-guard.js";
import { createPlanChangeInReply } from "./plan-change-in-reply.js";
import type { ChatPart, ChatSignals, DesktopChatPorts } from "./ports.js";
import { createChatSender, type ChatSender } from "./sender.js";
import { startDesktopChat } from "./start.js";
import { createChatStateReader } from "./state.js";
import { createWorkoutCard, type WorkoutCard } from "./workout-card.js";

const AI_CHECK_FILE = "ai-check.json";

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

export function createChatAttachmentTurns(input: ChatAttachmentTurnsInput) {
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
  } satisfies ChatAttachmentTurnPort;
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
  workouts: WorkoutCard,
  sender: ChatSender = createChatSender(() => ports, workouts),
  closeFreeCoach: () => void = () => undefined,
): DesktopChat {
  const start = () => sender.hold(() => startDesktopChat(ports, sender));
  const started = start().catch(failed);
  const closeSender = sender.open(failed);
  const stopListening = ports.signals.listen((part) => {
    if (part.kind === "everything") start().catch(failed);
  });
  started.then(sender.recheck).catch(failed);
  const reader = createChatStateReader(ports, sender, workouts, failed);
  const everything = () => started.then(reader.everything);
  const feed = createChatFeed({
    reader: { ...reader, everything },
    signals: ports.signals,
    epoch: randomUUID(),
    failed,
  });
  const stopMidnight = signalEachMidnight(ports);
  return {
    ...feed,
    close() {
      stopListening();
      closeSender();
      stopMidnight();
      feed.close();
      closeFreeCoach();
    },
    act: createChatActions(ports, sender, workouts, failed),
    changed: (kind) => ports.signals.changed({ kind }),
  };
}

export function createChatWiring(dataDir: string) {
  let opened: DesktopChatPorts | undefined;
  const ports = () => {
    if (opened === undefined) throw new Error("The desktop Chat is not open yet.");
    return opened;
  };
  const workouts = createWorkoutCard(ports, dataDir);
  const sender = createChatSender(ports, workouts);
  let recheck = (): void => undefined;
  let freeCoach: FreeCoachService | undefined;
  const enginePorts: ChatEnginePorts = joinEnginePorts(
    workouts,
    createPlanChangeInReply(ports),
    sender.enginePort,
    lateFreeCoachPort(() => freeCoach),
  );
  return {
    signals: createChatSignals(),
    enginePorts,
    attachmentsOfTurns: (repository: ChatAttachmentRepository): ChatAttachmentRepository => ({
      ...repository,
      linkMessage: async (message) => {
        if (message.conversationId !== TIMELINE_CHAT_ID) await repository.linkMessage(message);
      },
    }),
    history: createChatHistoryGuard(ports, sender, workouts),
    recheck: () => recheck(),
    open(chatPorts: DesktopChatPorts, failed: (error: unknown) => void): DesktopChat {
      const service = openFreeCoach(chatPorts, dataDir, failed);
      freeCoach = service;
      const aiCheck = createAiCheck({
        access: chatPorts.aiAccess,
        check: () => chatPorts.bundle().connectionCheck,
        changed: () => chatPorts.signals.changed({ kind: "rest" }),
        file: join(dataDir, AI_CHECK_FILE),
        failed,
      });
      opened = { ...chatPorts, freeCoach: service, aiCheck };
      recheck = () => {
        void aiCheck.run("if-unchecked").catch(failed);
        void sender.recheck().catch(failed);
      };
      void aiCheck.run("at-open").catch(failed);
      return createDesktopChat(opened, failed, workouts, sender, () => {
        aiCheck.close();
        service.close();
      });
    },
  };
}
