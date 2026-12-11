import { vi } from "vitest";
import type { CoachClient, CoachClientCallOptions } from "@enduragent/coach-client";
import type {
  ChatAttachmentComposerReadModel,
  ChatQueueRunResult,
  ChatQueueSnapshot,
  CoachTurnEventNotificationEnvelope,
  QueuedChatMessage,
  TurnEvent,
} from "@enduragent/coach-contract";
import { createChatController } from "../src/chat/controller";
import type { DesktopCoachClientProvider } from "../src/coach-client";
import { createChatViewAdapter } from "../src/state/adapters/chat";
import type { ChatSurfaceState } from "../src/state/chat-slice";

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
}

export function deliver(
  options: CoachClientCallOptions<"chat"> | undefined,
  event: TurnEvent,
): void {
  const envelope: CoachTurnEventNotificationEnvelope = {
    jsonrpc: "2.0",
    method: "coach.turnEvent",
    params: { requestId: 1, requestMethod: "resumeChatQueue", turnId: event.turnId, event },
  };
  options?.onNotificationEnvelope?.(envelope);
  options?.onEvent?.(event);
}

export const WAITING: QueuedChatMessage = {
  queuedMessageId: "queued-1",
  messageId: "message-queued-1",
  submissionId: "submission-queued-1",
  text: "How should I train this week?",
  kind: "ordinary",
  attachmentIds: [],
  position: 0,
  restored: false,
};

export const EMPTY_QUEUE: ChatQueueSnapshot = { schemaVersion: 1, revision: 0, items: [] };

export function emptyComposer(): ChatAttachmentComposerReadModel {
  return {
    schemaVersion: 1,
    capabilities: {
      schemaVersion: 1,
      active: { provider: "test", model: "text-only", transport: "test" },
      documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
      completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
      plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
      images: {
        enabled: false,
        mediaTypes: [],
        reason: "model_incompatible",
        source: "maintained_catalogue",
        checkedAt: "1998-08-24T08:00:00.000Z",
      },
    },
    draft: null,
  };
}

export function daemon(input: {
  readonly queue: () => ChatQueueSnapshot;
  readonly enqueue?: () => ChatQueueSnapshot;
  readonly resume: (
    options: CoachClientCallOptions<"chat">,
    request: { readonly chatId: string; readonly recheckHeldAi?: true },
  ) => Promise<ChatQueueRunResult>;
  readonly retry?: () => Promise<ChatQueueRunResult>;
}) {
  let resumeCalls = 0;
  let retryCalls = 0;
  const client: CoachClient = {
    handshake: {} as CoachClient["handshake"],
    call: vi.fn((method, request, options) => {
      if (method === "getCoachDecision") return Promise.resolve({ decision: null }) as never;
      if (method === "getChatAttachmentComposer") return Promise.resolve(emptyComposer()) as never;
      if (method === "listPlanningRequests") {
        return Promise.resolve({ deliveries: [], planCreation: null }) as never;
      }
      if (method === "getChatQueue") return Promise.resolve(input.queue()) as never;
      if (method === "enqueueChatMessage" && input.enqueue !== undefined) {
        return Promise.resolve(input.enqueue()) as never;
      }
      if (method === "resumeChatQueue") {
        resumeCalls += 1;
        return input.resume(
          options as CoachClientCallOptions<"chat">,
          request as { readonly chatId: string; readonly recheckHeldAi?: true },
        ) as never;
      }
      if (method === "retryQueuedTurn" && input.retry !== undefined) {
        retryCalls += 1;
        return input.retry() as never;
      }
      throw new TypeError(String(method));
    }),
    close: vi.fn(async () => undefined),
  };
  const clients: DesktopCoachClientProvider = {
    getClient: vi.fn(async () => client),
    reconnect: vi.fn(async () => client),
    onConnectionOpen: () => () => undefined,
    close: vi.fn(async () => undefined),
  };
  const queueReads = (): number =>
    vi.mocked(client.call).mock.calls.filter(([method]) => method === "getChatQueue").length;
  return { clients, resumeCalls: () => resumeCalls, retryCalls: () => retryCalls, queueReads };
}

export function coachSurface(clients: DesktopCoachClientProvider, aiReady: () => boolean) {
  const surfaces: ChatSurfaceState[] = [];
  const adapter = createChatViewAdapter({
    bufferStreaming: false,
    publish: (next) => surfaces.push(next),
  });
  const controller = createChatController({
    clients,
    view: adapter.view,
    refreshTrainingContext: async () => undefined,
    refreshSpend: async () => undefined,
    canDrain: aiReady,
  });
  const latest = (): ChatSurfaceState => {
    const surface = surfaces.at(-1);
    if (surface === undefined) throw new TypeError("nothing published");
    return surface;
  };
  const athlete = () =>
    latest()
      .messages.filter((message) => message.role === "athlete")
      .map((message) => ({ text: message.text, caption: message.caption }));
  return { controller, latest, athlete, history: (): readonly ChatSurfaceState[] => surfaces };
}

export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));
