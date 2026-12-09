import { describe, expect, it, vi } from "vitest";
import type { CoachClient, CoachClientCallOptions } from "@enduragent/coach-client";
import type { GetTimelinePageRpcResult, TurnEvent } from "@enduragent/coach-contract";
import { createChatController } from "../src/chat/controller";
import { CHAT_WORKING_COPY, type ChatState } from "../src/turn-state";

function transcriptPage(turnId: string, reachedStart = true): GetTimelinePageRpcResult {
  return {
    schemaVersion: 1,
    status: "page",
    items: [
      {
        seq: 1,
        localDay: "2001-01-01",
        entry: {
          kind: "turn",
          turnId,
          completedAt: "2001-01-01T00:00:00.000Z",
          athleteText: `Athlete ${turnId}`,
          coachText: `Coach ${turnId}`,
        },
      },
    ],
    reachedStart,
    reachedEnd: true,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
}

function emptyAttachmentComposer() {
  return {
    schemaVersion: 1 as const,
    capabilities: {
      schemaVersion: 1 as const,
      active: { provider: "test", model: "text-only", transport: "test" },
      documents: { enabled: true as const, extensions: ["pdf", "txt", "csv", "docx"] as const },
      completedActivities: { enabled: true as const, extensions: ["fit", "tcx", "gpx"] as const },
      plannedWorkouts: { enabled: true as const, extensions: ["zwo", "erg", "mrc"] as const },
      images: {
        enabled: false as const,
        mediaTypes: [] as const,
        reason: "model_incompatible" as const,
        source: "maintained_catalogue" as const,
        checkedAt: "2001-01-01T00:00:00.000Z",
      },
    },
    draft: null,
  };
}

function coachClient(input: {
  readonly chat?: (
    options: CoachClientCallOptions<"chat"> | undefined,
  ) => Promise<{ text: string }>;
  readonly queue?: { revision: number };
}): CoachClient {
  const queue = input.queue ?? { revision: 0 };
  let queuedCount = 0;
  let queued:
    | {
        queuedMessageId: string;
        submissionId: string;
        text: string;
        kind: "ordinary";
        position: number;
        restored: boolean;
      }
    | undefined;
  return {
    handshake: {} as CoachClient["handshake"],
    call: vi.fn((method, request, options) => {
      if (method === "getCoachDecision") {
        return Promise.resolve({ decision: null }) as never;
      }
      if (method === "getChatAttachmentComposer") {
        return Promise.resolve(emptyAttachmentComposer()) as never;
      }
      if (method === "getChatQueue") {
        return Promise.resolve({
          schemaVersion: 1,
          revision: queue.revision,
          items: queued === undefined ? [] : [queued],
        }) as never;
      }
      if (method === "listPlanningRequests") {
        return Promise.resolve({ deliveries: [], planCreation: null }) as never;
      }
      if (method === "enqueueChatMessage") {
        const value = request as { submissionId: string; text: string };
        queue.revision += 1;
        queuedCount += 1;
        queued = {
          queuedMessageId: `queued-${queuedCount}`,
          submissionId: value.submissionId,
          text: value.text,
          kind: "ordinary",
          position: 0,
          restored: false,
        };
        return Promise.resolve({
          schemaVersion: 1,
          revision: queue.revision,
          items: [queued],
        }) as never;
      }
      if (method === "resumeChatQueue" && input.chat !== undefined) {
        const queueOptions = {
          ...(options as CoachClientCallOptions<"chat">),
          requestMethod: "resumeChatQueue" as const,
        };
        return input.chat(queueOptions).then((response) => {
          queue.revision += 1;
          queued = undefined;
          return { snapshot: { schemaVersion: 1, revision: queue.revision, items: [] }, response };
        }) as never;
      }
      if (method === "chat" && input.chat !== undefined) {
        return input.chat(options as CoachClientCallOptions<"chat">) as never;
      }
      throw new TypeError();
    }),
    close: vi.fn(async () => {}),
  };
}

function deliver(options: CoachClientCallOptions<"chat"> | undefined, event: TurnEvent): void {
  const requestMethod = (
    options as (CoachClientCallOptions<"chat"> & { requestMethod?: "resumeChatQueue" }) | undefined
  )?.requestMethod;
  options?.onNotificationEnvelope?.({
    jsonrpc: "2.0",
    method: "coach.turnEvent",
    params: {
      requestId: 1,
      requestMethod: requestMethod ?? "chat",
      turnId: event.turnId,
      event,
    },
  });
  options?.onEvent?.(event);
}

function subject(input: {
  readonly client: CoachClient;
  readonly readTimelinePage: () => Promise<GetTimelinePageRpcResult>;
  readonly canType?: () => boolean;
}) {
  const states: ChatState[] = [];
  const controls: Array<
    Parameters<Parameters<typeof createChatController>[0]["view"]["render"]>[1]
  > = [];
  const controller = createChatController({
    clients: {
      getClient: vi.fn(async () => input.client),
      reconnect: vi.fn(async () => input.client),
      onConnectionOpen: () => () => {},
      close: vi.fn(async () => {}),
    },
    view: {
      render(state, nextControls) {
        states.push(structuredClone(state));
        controls.push(structuredClone(nextControls));
      },
    },
    refreshTrainingContext: vi.fn(async () => {}),
    refreshSpend: vi.fn(async () => {}),
    readTimelinePage: input.readTimelinePage,
    canType: input.canType ?? (() => true),
  });
  return { controller, states, controls };
}

describe("chat controller transcript hydration", () => {
  it("defers transcript hydration until the language is picked", async () => {
    let ready = false;
    const client = coachClient({});
    const readTimelinePage = vi.fn(async () => transcriptPage("turn-1"));
    const { controller, states } = subject({
      client,
      readTimelinePage,
      canType: () => ready,
    });

    await controller.start();

    expect(readTimelinePage).not.toHaveBeenCalled();
    expect(client.call).not.toHaveBeenCalled();
    expect(states.at(-1)?.messages).toHaveLength(0);

    ready = true;
    await controller.resume();

    await vi.waitFor(() => {
      expect(readTimelinePage).toHaveBeenCalledTimes(1);
      expect(states.at(-1)?.messages).toHaveLength(2);
    });
    expect(client.call).toHaveBeenCalledTimes(4);
    expect(client.call).toHaveBeenCalledWith("getCoachDecision", { chatId: "desktop" });
    expect(client.call).toHaveBeenCalledWith("listPlanningRequests", { chatId: "desktop" });
    expect(client.call).not.toHaveBeenCalledWith("resumePlanningRequests", {});
  });

  it("renders the first persisted page alongside a still-pending live readiness probe", async () => {
    const attachments = deferred<ReturnType<typeof emptyAttachmentComposer>>();
    const client = coachClient({});
    vi.mocked(client.call).mockImplementation((method) => {
      if (method === "getCoachDecision") return Promise.resolve({ decision: null }) as never;
      if (method === "getChatAttachmentComposer") return attachments.promise as never;
      if (method === "getChatQueue")
        return Promise.resolve({ schemaVersion: 1, revision: 0, items: [] }) as never;
      if (method === "listPlanningRequests") {
        return Promise.resolve({ deliveries: [], planCreation: null }) as never;
      }
      throw new TypeError();
    });
    const { controller, states } = subject({
      client,
      readTimelinePage: async () => transcriptPage("turn-1"),
    });

    const readiness = controller.start();
    await vi.waitFor(() => expect(states.at(-1)?.messages).toHaveLength(2));

    expect(states.at(-1)?.messages).toMatchObject([
      { id: "history:athlete:turn-1", historical: true },
      { id: "history:coach:turn-1", historical: true },
    ]);
    attachments.resolve(emptyAttachmentComposer());
    await readiness;
  });

  it("sends after decision recovery without waiting for transcript hydration", async () => {
    const hydration = deferred<GetTimelinePageRpcResult>();
    const client = coachClient({
      chat: async (options) => {
        deliver(options, { type: "final-text", turnId: "turn-live", text: "Live coach" });
        options?.onTerminalEnvelope?.({
          jsonrpc: "2.0",
          id: 1,
          result: { text: "Live coach" },
        });
        return { text: "Live coach" };
      },
    });
    const { controller, states, controls } = subject({
      client,
      readTimelinePage: () => hydration.promise,
    });
    const starting = controller.start();
    await vi.waitFor(() => expect(controls.at(-1)?.decisionLoading).toBe(false));

    await expect(controller.submit("Live athlete")).resolves.toBe(true);
    await vi.waitFor(() => expect(states.at(-1)?.messages).toHaveLength(2));

    hydration.resolve(transcriptPage("turn-live"));
    await starting;
    await vi.waitFor(() => {
      expect(states.at(-1)?.messages).toHaveLength(2);
      expect(states.at(-1)?.messages.every((message) => message.historical !== true)).toBe(true);
    });
  });

  it("keeps a live in-flight turn visible while a reset signal refreshes persisted history", async () => {
    const recovery = deferred<GetTimelinePageRpcResult>();
    const finishChat = deferred<void>();
    const restart: GetTimelinePageRpcResult = {
      schemaVersion: 1,
      status: "restart-required",
    };
    const readTimelinePage = vi
      .fn()
      .mockResolvedValueOnce(transcriptPage("turn-old", false))
      .mockResolvedValueOnce(restart)
      .mockImplementationOnce(() => recovery.promise);
    const client = coachClient({
      chat: async (options) => {
        await finishChat.promise;
        deliver(options, { type: "final-text", turnId: "turn-live", text: "Live coach" });
        options?.onTerminalEnvelope?.({
          jsonrpc: "2.0",
          id: 1,
          result: { text: "Live coach" },
        });
        return { text: "Live coach" };
      },
    });
    const { controller, states } = subject({ client, readTimelinePage });
    await controller.start();
    const submission = controller.submit("Live athlete");

    const pagination = controller.loadEarlier();
    await vi.waitFor(() => expect(readTimelinePage).toHaveBeenCalledTimes(3));

    expect(states.at(-1)).toMatchObject({
      status: "streaming",
      progress: CHAT_WORKING_COPY,
      messages: [
        { role: "athlete", text: "Live athlete" },
        { role: "coach", text: "" },
      ],
    });

    recovery.resolve({
      schemaVersion: 1,
      status: "page",
      items: [],
      reachedStart: true,
      reachedEnd: true,
    });
    await pagination;
    finishChat.resolve();
    await submission;
  });
  it("clears live turns and the saved choice that Delete history removed", async () => {
    const empty: GetTimelinePageRpcResult = {
      schemaVersion: 1,
      status: "page",
      items: [],
      reachedStart: true,
      reachedEnd: true,
    };
    const answered = {
      decisionId: "decision-1",
      chatId: "desktop",
      messageId: "message-1",
      question: "Ride with the group?",
      status: "answered" as const,
      options: [
        {
          id: "keep",
          label: "Keep the plan",
          description: "Ride the session as written.",
          recommended: true,
          consequence: "The session stays as planned.",
        },
      ],
      answer: { kind: "option" as const, optionId: "keep" },
      consequence: "The session stays as planned.",
      continuation: { status: "completed" as const, continuationId: "c-1", turnId: "turn-old" },
    };
    let erased = false;
    const client = coachClient({
      chat: async (options) => {
        deliver(options, { type: "final-text", turnId: "turn-live", text: "Live coach" });
        options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Live coach" } });
        return { text: "Live coach" };
      },
    });
    const call = vi.mocked(client.call).getMockImplementation()!;
    vi.mocked(client.call).mockImplementation((method, request, options) =>
      method === "getCoachDecision"
        ? (Promise.resolve({ decision: erased ? null : answered }) as never)
        : call(method, request, options),
    );
    const { controller, states, controls } = subject({
      client,
      readTimelinePage: async () => empty,
    });
    await controller.start();
    await expect(controller.submit("Live athlete")).resolves.toBe(true);
    await vi.waitFor(() => {
      expect(states.at(-1)?.status).toBe("idle");
      expect(states.at(-1)?.messages).toHaveLength(2);
    });
    expect(controls.at(-1)?.decision?.value?.decisionId).toBe("decision-1");

    erased = true;
    await controller.historyErased();

    expect(states.at(-1)?.messages).toEqual([]);
    expect(controls.at(-1)?.decision?.value).toBeNull();
  });

  it("sends the first message after Delete everything restarts the daemon queue revision", async () => {
    const empty: GetTimelinePageRpcResult = {
      schemaVersion: 1,
      status: "page",
      items: [],
      reachedStart: true,
      reachedEnd: true,
    };
    const queue = { revision: 0 };
    const sent: string[] = [];
    const client = coachClient({
      queue,
      chat: async (options) => {
        const turnId = `turn-${sent.length + 1}`;
        sent.push(turnId);
        deliver(options, { type: "final-text", turnId, text: `Coach ${turnId}` });
        options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Coach" } });
        return { text: `Coach ${turnId}` };
      },
    });
    const { controller, states } = subject({ client, readTimelinePage: async () => empty });
    await controller.start();
    await expect(controller.submit("Before the erase")).resolves.toBe(true);
    await vi.waitFor(() => expect(states.at(-1)?.status).toBe("idle"));
    expect(sent).toEqual(["turn-1"]);

    queue.revision = 0;
    await controller.historyErased();
    await expect(controller.submit("After the erase")).resolves.toBe(true);

    await vi.waitFor(() => expect(sent).toEqual(["turn-1", "turn-2"]));
    await vi.waitFor(() =>
      expect(states.at(-1)?.messages).toMatchObject([
        { role: "athlete", text: "After the erase" },
        { role: "coach", text: "Coach turn-2" },
      ]),
    );
  });
});
