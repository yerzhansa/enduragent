import { describe, expect, it, vi } from "vitest";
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
import { unfinishedDecision } from "../src/chat/controller-helpers";
import type { DesktopCoachClientProvider } from "../src/coach-client";
import { createChatViewAdapter } from "../src/state/adapters/chat";
import { EMPTY_CHAT_SURFACE, type ChatSurfaceState } from "../src/state/chat-slice";
import { chatResumeDue, READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
}

function deliver(options: CoachClientCallOptions<"chat"> | undefined, event: TurnEvent): void {
  const envelope: CoachTurnEventNotificationEnvelope = {
    jsonrpc: "2.0",
    method: "coach.turnEvent",
    params: { requestId: 1, requestMethod: "resumeChatQueue", turnId: event.turnId, event },
  };
  options?.onNotificationEnvelope?.(envelope);
  options?.onEvent?.(event);
}

const WAITING: QueuedChatMessage = {
  queuedMessageId: "queued-1",
  messageId: "message-queued-1",
  submissionId: "submission-queued-1",
  text: "How should I train this week?",
  kind: "ordinary",
  attachmentIds: [],
  position: 0,
  restored: false,
};

const EMPTY_QUEUE: ChatQueueSnapshot = { schemaVersion: 1, revision: 0, items: [] };
const HELD: ChatQueueSnapshot = {
  schemaVersion: 1,
  revision: 1,
  items: [WAITING],
  hold: { kind: "no-ai" },
};

function emptyComposer(): ChatAttachmentComposerReadModel {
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

function daemon(input: {
  readonly queue: () => ChatQueueSnapshot;
  readonly enqueue?: () => ChatQueueSnapshot;
  readonly resume: (options: CoachClientCallOptions<"chat">) => Promise<ChatQueueRunResult>;
  readonly retry?: () => Promise<ChatQueueRunResult>;
}) {
  let resumeCalls = 0;
  let retryCalls = 0;
  const client: CoachClient = {
    handshake: {} as CoachClient["handshake"],
    call: vi.fn((method, _request, options) => {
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
        return input.resume(options as CoachClientCallOptions<"chat">) as never;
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
  return { clients, resumeCalls: () => resumeCalls, retryCalls: () => retryCalls };
}

function coachSurface(clients: DesktopCoachClientProvider, aiReady: () => boolean) {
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
  return { controller, latest, athlete };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

describe("messages sent with no AI wait under the daemon's no-ai hold", () => {
  it("NoMessageLost, NoModelCallWithoutAI: a message sent with no AI stays queued under the hold", async () => {
    let queue = EMPTY_QUEUE;
    const fake = daemon({
      queue: () => queue,
      enqueue: () => (queue = HELD),
      resume: () => Promise.reject(new Error("no model call without an AI")),
    });
    const { controller, latest } = coachSurface(fake.clients, () => false);
    await controller.start();

    await expect(controller.submit(WAITING.text)).resolves.toBe(true);
    await settle();

    expect(latest().queued.map((message) => message.text)).toEqual([WAITING.text]);
    expect(latest().queueHold).toEqual({ kind: "no-ai" });
    expect(latest().status).toBe("idle");
    expect(fake.resumeCalls()).toBe(0);
    controller.dispose();
  });

  it("NoMessageLost, NoModelCallWithoutAI: a no-ai refusal keeps the message queued with no error and stops the drain", async () => {
    const fake = daemon({
      queue: () => ({ schemaVersion: 1, revision: 1, items: [WAITING] }),
      resume: async () => ({ snapshot: { ...HELD, revision: 2 }, refusal: { kind: "no-ai" } }),
    });
    const { controller, latest, athlete } = coachSurface(fake.clients, () => true);
    await controller.start();

    await vi.waitFor(() => expect(latest().queueHold).toEqual({ kind: "no-ai" }));
    await settle();

    expect(fake.resumeCalls(), "the drain kept asking a daemon with no AI").toBe(1);
    expect(latest().status).toBe("idle");
    expect(latest().queued.map((message) => message.id)).toEqual([WAITING.queuedMessageId]);
    expect(athlete(), "the refused message stayed in the conversation").toEqual([]);
    expect(latest().coachProgress).toBeNull();
    expect(latest().notice).toBeNull();
    controller.dispose();
  });

  it("WaitingMessageNeverStuck, OneReplyPerMessage: a no-ai refusal while the AI looks ready waits for the next resume, then sends once", async () => {
    let daemonHasAi = false;
    let queue: ChatQueueSnapshot = { schemaVersion: 1, revision: 1, items: [WAITING] };
    let runOptions: CoachClientCallOptions<"chat"> | undefined;
    const run = deferred<ChatQueueRunResult>();
    const fake = daemon({
      queue: () => queue,
      resume: async (options) => {
        if (!daemonHasAi) {
          queue = { ...HELD, revision: 2 };
          return { snapshot: queue, refusal: { kind: "no-ai" } };
        }
        runOptions = options;
        return run.promise;
      },
    });
    const { controller, latest, athlete } = coachSurface(fake.clients, () => true);
    await controller.start();
    await vi.waitFor(() => expect(latest().queueHold).toEqual({ kind: "no-ai" }));
    await controller.start();
    await settle();
    expect(fake.resumeCalls(), "the drain asked a daemon with no AI again on its own").toBe(1);

    daemonHasAi = true;
    void controller.resume();
    await vi.waitFor(() => expect(runOptions).toBeDefined());
    deliver(runOptions, { type: "turn-start", turnId: "turn-1", chatId: "desktop" });
    deliver(runOptions, { type: "final-text", turnId: "turn-1", text: "Ride easy twice." });
    runOptions?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: {} });
    queue = { schemaVersion: 1, revision: 3, items: [] };
    run.resolve({ snapshot: queue, response: { text: "Ride easy twice." } });

    await vi.waitFor(() => expect(latest().status).toBe("idle"));
    await settle();
    expect(fake.resumeCalls()).toBe(2);
    expect(athlete()).toEqual([{ text: WAITING.text, caption: undefined }]);
    expect(latest().queued).toEqual([]);
    controller.dispose();
  });

  it("WaitingMessageNeverStuck, OneReplyPerMessage: the AI turning ready sends the waiting message exactly once", async () => {
    let aiReady = false;
    let queue = HELD;
    const run = deferred<ChatQueueRunResult>();
    let runOptions: CoachClientCallOptions<"chat"> | undefined;
    const fake = daemon({
      queue: () => queue,
      resume: (options) => {
        runOptions = options;
        return run.promise;
      },
    });
    const { controller, latest, athlete } = coachSurface(fake.clients, () => aiReady);
    await controller.start();
    await settle();
    expect(fake.resumeCalls()).toBe(0);
    expect(latest().queueHold).toEqual({ kind: "no-ai" });

    aiReady = true;
    void controller.resume();
    await vi.waitFor(() => expect(runOptions).toBeDefined());

    expect(latest().status).toBe("streaming");
    expect(athlete()).toEqual([{ text: WAITING.text, caption: "sent" }]);
    expect(latest().queued, "the sending message stayed in Queued messages").toEqual([]);
    expect(latest().queueHold, "a stale hold outlived the send").toBeNull();

    deliver(runOptions, { type: "turn-start", turnId: "turn-1", chatId: "desktop" });
    deliver(runOptions, { type: "final-text", turnId: "turn-1", text: "Ride easy twice." });
    runOptions?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: {} });
    queue = { schemaVersion: 1, revision: 3, items: [] };
    run.resolve({ snapshot: queue, response: { text: "Ride easy twice." } });

    await vi.waitFor(() => expect(latest().status).toBe("idle"));
    await settle();
    expect(athlete(), "Sent shows only while the turn is in flight").toEqual([
      { text: WAITING.text, caption: undefined },
    ]);
    expect(latest().queueHold).toBeNull();
    expect(fake.resumeCalls()).toBe(1);
    controller.dispose();
  });

  it("does not caption a message that never waited", async () => {
    const run = deferred<ChatQueueRunResult>();
    let runOptions: CoachClientCallOptions<"chat"> | undefined;
    const fake = daemon({
      queue: () => ({ schemaVersion: 1, revision: 1, items: [WAITING] }),
      resume: (options) => {
        runOptions = options;
        return run.promise;
      },
    });
    const { controller, latest, athlete } = coachSurface(fake.clients, () => true);
    void controller.start();
    await vi.waitFor(() => expect(runOptions).toBeDefined());

    expect(latest().status).toBe("streaming");
    expect(athlete()).toEqual([{ text: WAITING.text, caption: undefined }]);
    controller.dispose();
  });

  it("NoMessageLost: Retry with no AI keeps the Retry offer and adds no hold", async () => {
    const claimed: ChatQueueSnapshot = {
      schemaVersion: 1,
      revision: 4,
      items: [WAITING],
      retryRequired: {
        claimId: "claim-1",
        queuedMessageIds: [WAITING.queuedMessageId],
        turnId: "turn-1",
        status: "retry-required",
      },
    };
    const fake = daemon({
      queue: () => claimed,
      resume: () => Promise.reject(new Error("a claimed head never resumes")),
      retry: async () => ({ snapshot: claimed, refusal: { kind: "no-ai" } }),
    });
    const { controller, latest } = coachSurface(fake.clients, () => true);
    await controller.start();
    await vi.waitFor(() => expect(latest().noticeRetry).toBe(true));

    await controller.retry();
    await settle();

    expect(fake.retryCalls()).toBe(1);
    expect(latest().status).toBe("idle");
    expect(latest().retryRequired?.claimId).toBe("claim-1");
    expect(latest().noticeRetry, "the Retry offer vanished after a no-ai refusal").toBe(true);
    expect(latest().queueHold).toBeNull();
    controller.dispose();
  });

  it("keeps a saved Coach choice quietly saved when its continuation is refused for no AI", () => {
    expect(
      unfinishedDecision({
        decision: {
          decisionId: "decision-1",
          chatId: "desktop",
          messageId: "message-1",
          question: "Choose tomorrow's priority.",
          status: "answered",
          options: [
            {
              id: "recovery",
              label: "Prioritize recovery",
              description: "Choose an easy day.",
              recommended: true,
              consequence: "Tomorrow becomes a recovery day.",
            },
          ],
          answer: { kind: "option", optionId: "recovery" },
          consequence: "Tomorrow becomes a recovery day.",
          continuation: { continuationId: "continuation-1", status: "pending" },
        },
        refusal: { kind: "no-ai" },
      }),
    ).toEqual({ phase: "idle", error: null });
  });
});

describe("when the Coach asks the daemon to send waiting messages", () => {
  const ready = {
    ...useEnduragentStore.getState(),
    onboarding: READY_ONBOARDING,
    chat: { ...EMPTY_CHAT_SURFACE, queueHold: { kind: "no-ai" } },
  } as const;
  const noAi = {
    ...ready,
    onboarding: { ...READY_ONBOARDING, readiness: { provider: false, trainingData: true } },
  };

  it("WaitingMessageNeverStuck: resumes when the AI turns ready", () => {
    expect(chatResumeDue(ready, noAi)).toBe(true);
    expect(chatResumeDue(noAi, ready)).toBe(false);
  });

  it("WaitingMessageNeverStuck: resumes on the next readiness publish while a message still waits", () => {
    const published = { ...ready, onboarding: { ...READY_ONBOARDING } };
    expect(chatResumeDue(published, ready)).toBe(true);
    expect(
      chatResumeDue(
        { ...published, chat: { ...ready.chat, queueHold: null } },
        { ...ready, chat: { ...ready.chat, queueHold: null } },
      ),
      "resumed with nothing waiting",
    ).toBe(false);
  });

  it("does not resume again when only the chat changed, so a refused resume cannot loop", () => {
    const refused = { ...ready, chat: { ...ready.chat, queued: [] } };
    expect(chatResumeDue(refused, ready)).toBe(false);
  });
});
