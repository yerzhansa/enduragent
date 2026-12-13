import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TurnEvent } from "@enduragent/coach-contract";
import type { LanguageResolution } from "@enduragent/i18n";
import { cyclingSport } from "@enduragent/sport-cycling";
import { createCoachEngine } from "../src/index.js";
import { createCoachDecisionTool } from "../src/agent/coach-decision-tool.js";
import { getTurnContext } from "../src/agent/turn-context.js";
import type { EngineHostPorts, ModelTransportRequest } from "../src/host-ports.js";
import type { AttachmentCapabilitiesPort, ChatAttachmentTurnPort } from "../src/host-ports.js";
import type { GenerateResult, Sport } from "../src/sport.js";
import { baseAgentConfig } from "./helpers/base-agent-config.js";
import { enqueue } from "./helpers/queue-seed.js";

const roots: string[] = [];

afterEach(() => {
  roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }));
});

function generated(text: string): GenerateResult {
  const usage = {
    inputTokens: 1,
    outputTokens: 1,
    totalTokens: 2,
    inputTokenDetails: { noCacheTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    outputTokenDetails: { textTokens: 1, reasoningTokens: 0 },
  };
  return { text, toolCalls: [], finishReason: "stop", usage, totalUsage: usage, steps: 1 };
}

function setup(
  root = mkdtempSync(join(tmpdir(), "engine-chat-queue-")),
  generate: (request: ModelTransportRequest) => Promise<GenerateResult> = async () =>
    generated("Done"),
  chatAttachments?: ChatAttachmentTurnPort,
  attachmentCapabilities?: AttachmentCapabilitiesPort,
) {
  if (!roots.includes(root)) roots.push(root);
  const base = baseAgentConfig(root);
  let sequence = 0;
  const ports: EngineHostPorts = {
    ...base,
    transcriptWriter: base.chatStore as unknown as EngineHostPorts["transcriptWriter"],
    randomId: () => `id-${++sequence}`,
    modelTransportDecorator: () => ({ generate }),
    ...(chatAttachments === undefined ? {} : { chatAttachments }),
    ...(attachmentCapabilities === undefined ? {} : { attachmentCapabilities }),
  };
  return {
    root,
    ports,
    engine: createCoachEngine({ sport: cyclingSport as unknown as Sport, ports }),
  };
}

describe("engine durable chat queue", () => {
  it("persists the full queued message through a decision continuation", async () => {
    const requests: ModelTransportRequest[] = [];
    const { engine, ports } = setup(undefined, async (request) => {
      requests.push(request);
      if (requests.length === 1) {
        if (ports.coachDecisions === undefined) throw new Error("Missing decision store");
        const decisionTool = createCoachDecisionTool({
          store: ports.coachDecisions,
          randomId: ports.randomId,
          now: () => 0,
        });
        if (decisionTool?.execute === undefined) throw new Error("Missing decision tool");
        await decisionTool.execute(
          {
            question: "Choose tomorrow's priority.",
            options: [
              {
                label: "Recovery",
                description: "Ride easy.",
                recommended: true,
                consequence: "Tomorrow becomes a recovery day.",
              },
              {
                label: "Tempo",
                description: "Keep the planned work.",
                recommended: false,
                consequence: "Tomorrow keeps the tempo session.",
              },
            ],
          },
          {
            toolCallId: "decision-tool",
            messages: [],
            experimental_context: request.options.context,
          },
        );
        return generated("");
      }
      return generated("Keep tomorrow easy.");
    });
    const resolveFor = vi.spyOn(ports.language, "resolveFor");
    for (const [submissionId, text] of [
      ["earlier-message", "How was my ride?"],
      ["latest-message", "Come recupero domani?"],
    ] as const) {
      enqueue(ports, { chatId: "desktop", submissionId, text });
    }

    await engine.resumeChatQueue!({ chatId: "desktop" });

    expect(resolveFor).toHaveBeenCalledExactlyOnceWith({
      chatId: "desktop",
      athleteText: "Come recupero domani?",
    });
    const decision = await ports.coachDecisions?.getDecision("desktop");
    const option = decision?.options[0];
    if (decision == null || option === undefined) throw new Error("Missing queued decision");
    expect(
      getTurnContext({ experimental_context: requests[0]?.options.context })?.athleteText,
    ).toBe("How was my ride?\n\nCome recupero domani?");

    await expect(
      engine.answerCoachDecision({
        chatId: "desktop",
        decisionId: decision.decisionId,
        answer: { kind: "option", optionId: option.id },
      }),
    ).resolves.toMatchObject({
      decision: {
        status: "answered",
        continuation: { status: "completed", coachText: "Keep tomorrow easy." },
      },
    });
    expect(resolveFor).toHaveBeenLastCalledWith({
      chatId: "desktop",
      athleteText: "How was my ride?\n\nCome recupero domani?",
    });
    expect(requests).toHaveLength(2);
  });

  it("waits for the active chat before resolving a queued turn's language", async () => {
    let markStarted!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const requests: ModelTransportRequest[] = [];
    const { engine, ports } = setup(undefined, async (request) => {
      requests.push(request);
      if (requests.length === 1) {
        markStarted();
        await gate;
      }
      return generated("Done");
    });
    const resolveFor = vi.spyOn(ports.language, "resolveFor");
    const claim = vi.spyOn(ports.chatStore, "claimChatQueue");
    let language: LanguageResolution = { language: "it", source: "preference", locale: "it-IT" };
    resolveFor.mockImplementation(async () => language);
    const active = engine.chat({
      chatId: "desktop",
      message: "Earlier turn",
      turn: { language: "en", languageSource: "preference" },
    });
    await started;
    enqueue(ports, {
      chatId: "desktop",
      submissionId: "later",
      text: "Come recupero?",
    });
    const queued = engine.resumeChatQueue!({ chatId: "desktop" });
    try {
      await vi.waitFor(() => expect(claim).toHaveBeenCalledOnce());
      expect(resolveFor).not.toHaveBeenCalled();
      language = { language: "ja", source: "preference", locale: "ja-JP" };
    } finally {
      release();
      await active;
      await queued;
    }
    expect(resolveFor).toHaveBeenCalledExactlyOnceWith({
      chatId: "desktop",
      athleteText: "Come recupero?",
    });
    expect(requests.at(-1)?.options.system).toContain("The athlete chose Japanese (日本語).");
  });

  it("resolves the latest queued athlete message at execution", async () => {
    const requests: ModelTransportRequest[] = [];
    const { engine, ports } = setup(undefined, async (request) => {
      requests.push(request);
      if (requests.length === 1) throw new Error("failed turn");
      return generated("Done");
    });
    const resolveFor = vi.spyOn(ports.language, "resolveFor");
    const language: LanguageResolution = { language: "it", source: "preference", locale: "it-IT" };
    resolveFor.mockResolvedValue(language);
    enqueue(ports, {
      chatId: "desktop",
      submissionId: "earlier-message",
      text: "How was my ride?",
    });
    enqueue(ports, {
      chatId: "desktop",
      submissionId: "latest-message",
      text: "Come recupero domani?",
    });
    expect(resolveFor).not.toHaveBeenCalled();
    await expect(engine.resumeChatQueue!({ chatId: "desktop" })).rejects.toThrow("failed turn");
    expect(resolveFor).toHaveBeenCalledExactlyOnceWith({
      chatId: "desktop",
      athleteText: "Come recupero domani?",
    });
    expect(requests[0]?.options.system).toContain("The athlete chose Italian (Italiano).");
    expect(
      getTurnContext({ experimental_context: requests[0]?.options.context })?.athleteText,
    ).toBe("How was my ride?\n\nCome recupero domani?");
  });

  it("imports queued attachments before Coach and exposes only normalized canonical activity fields", async () => {
    const order: string[] = [];
    const prepareQueuedTurn = vi.fn(async () => {
      order.push("prepared");
      return {
        activities: [
          {
            attachmentId: "attachment-1",
            messageId: "id-2",
            activityIds: ["activity-1"],
            sessions: [
              {
                activityId: "activity-1",
                sport: "cycling",
                startUtc: 1_777_000_000,
                elapsedSeconds: 3_600,
                distanceMeters: 40_000,
              },
            ],
          },
        ],
        attachments: [
          {
            attachmentId: "attachment-1",
            displayName: "morning-ride.fit",
            kind: "activity" as const,
            extension: "fit" as const,
          },
        ],
      };
    });
    const completeQueuedTurn = vi.fn(async () => {
      order.push("completed");
    });
    const requests: ModelTransportRequest[] = [];
    const value = setup(
      undefined,
      async (request) => {
        order.push("coach");
        requests.push(request);
        return generated("Reviewed");
      },
      { prepareQueuedTurn, completeQueuedTurn },
    );
    const transcriptAppend = vi.spyOn(value.ports.transcriptWriter, "appendCompletedTurn");
    enqueue(value.ports, {
      chatId: "desktop",
      submissionId: "submission-1",
      text: "Review the ride",
      attachmentIds: ["attachment-1"],
    });
    await expect(value.engine.resumeChatQueue!({ chatId: "desktop" })).resolves.toMatchObject({
      response: { text: "Reviewed" },
      snapshot: { items: [] },
    });
    expect(prepareQueuedTurn).toHaveBeenCalledWith({
      chatId: "desktop",
      messages: [{ messageId: "id-2", attachmentIds: ["attachment-1"] }],
    });
    expect(completeQueuedTurn).toHaveBeenCalledWith({
      chatId: "desktop",
      messageIds: ["id-2"],
    });
    expect(order).toEqual(["prepared", "coach", "completed"]);
    const providerMessages = JSON.stringify(requests[0]?.options.messages);
    expect(providerMessages).toContain("Canonical Training activities imported");
    expect(providerMessages).toContain("activity-1");
    expect(providerMessages).not.toContain("raw-fit-private-bytes");
    expect(transcriptAppend).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [
          {
            attachmentId: "attachment-1",
            displayName: "morning-ride.fit",
            kind: "activity",
            extension: "fit",
          },
        ],
      }),
    );
  });

  it("leaves the stable queue claim retryable when attachment preparation fails before Coach", async () => {
    const generate = vi.fn(async () => generated("Unexpected"));
    const prepareQueuedTurn = vi
      .fn<ChatAttachmentTurnPort["prepareQueuedTurn"]>()
      .mockRejectedValue(new Error("import interrupted"));
    const { engine, ports } = setup(undefined, generate, {
      prepareQueuedTurn,
      completeQueuedTurn: async () => {},
    });
    enqueue(ports, {
      chatId: "desktop",
      submissionId: "submission-1",
      text: "Review the ride",
      attachmentIds: ["attachment-1"],
    });
    await expect(engine.resumeChatQueue!({ chatId: "desktop" })).rejects.toThrow(
      "import interrupted",
    );
    expect(generate).not.toHaveBeenCalled();
    const interrupted = await engine.getChatQueue!({ chatId: "desktop" });
    expect(interrupted).toMatchObject({
      items: [{ messageId: "id-2", attachmentIds: ["attachment-1"] }],
      retryRequired: { queuedMessageIds: ["id-1"] },
    });
  });

  it("recovers attachment completion after restart without sending a completed turn twice", async () => {
    const generate = vi.fn(async () => generated("Reviewed once"));
    const completeQueuedTurn = vi
      .fn<ChatAttachmentTurnPort["completeQueuedTurn"]>()
      .mockRejectedValueOnce(new Error("completion interrupted"))
      .mockResolvedValue(undefined);
    const chatAttachments: ChatAttachmentTurnPort = {
      prepareQueuedTurn: async () => ({
        activities: [],
        attachments: [
          {
            attachmentId: "attachment-1",
            displayName: "ride.fit",
            kind: "activity",
            extension: "fit",
          },
        ],
      }),
      completeQueuedTurn,
    };
    const first = setup(undefined, generate, chatAttachments);
    const queued = enqueue(first.ports, {
      chatId: "desktop",
      submissionId: "submission-recovery",
      text: "Review the ride",
      attachmentIds: ["attachment-1"],
    });

    await expect(first.engine.resumeChatQueue!({ chatId: "desktop" })).rejects.toThrow(
      "completion interrupted",
    );

    const restored = setup(first.root, generate, chatAttachments);
    const recovered = await restored.engine.getChatQueue!({ chatId: "desktop" });
    expect(recovered.items).toEqual([]);
    expect(recovered).not.toHaveProperty("retryRequired");
    expect(completeQueuedTurn).toHaveBeenNthCalledWith(2, {
      chatId: "desktop",
      messageIds: [queued.items[0]!.messageId],
    });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("revalidates capability before Send and keeps provider image bytes out of history", async () => {
    const order: string[] = [];
    const capabilities: Awaited<ReturnType<AttachmentCapabilitiesPort["resolve"]>> = {
      schemaVersion: 1,
      active: { provider: "openai", model: "gpt-5.6-sol", transport: "ai-sdk" },
      documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
      completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
      plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
      images: {
        enabled: true,
        mediaTypes: ["image/png", "image/jpeg", "image/webp"],
        reason: "supported",
        source: "maintained_catalogue",
        checkedAt: "2026-08-26T00:00:00.000Z",
      },
    };
    const mediaBytes = new Uint8Array([137, 80, 78, 71]);
    const prepareQueuedTurn = vi.fn(async (request) => {
      order.push("prepared");
      expect(request.capabilities).toEqual(capabilities);
      return {
        activities: [],
        nativeMedia: [
          {
            attachmentId: "attachment-1",
            mediaType: "image/png" as const,
            bytes: mediaBytes,
            width: 1,
            height: 1,
          },
        ],
      };
    });
    const requests: ModelTransportRequest[] = [];
    const value = setup(
      undefined,
      async (request) => {
        order.push("coach");
        requests.push(request);
        return generated("Reviewed image");
      },
      { prepareQueuedTurn, completeQueuedTurn: async () => {} },
      {
        resolve: async () => {
          order.push("capability");
          return capabilities;
        },
      },
    );
    enqueue(value.ports, {
      chatId: "desktop",
      submissionId: "submission-image",
      text: "Review this image",
      attachmentIds: ["attachment-1"],
    });
    await value.engine.resumeChatQueue!({ chatId: "desktop" });
    expect(order).toEqual(["capability", "prepared", "coach"]);
    const providerUser = requests[0]?.options.messages?.at(-1);
    expect(providerUser).toMatchObject({
      role: "user",
      content: [
        { type: "text", text: expect.stringContaining("Review this image") },
        { type: "image", image: mediaBytes, mediaType: "image/png" },
      ],
    });
    const history = (await value.ports.chatStore.load("desktop")).messages;
    expect(history).toMatchObject([
      { role: "user", content: expect.stringMatching(/^Review this image\nCurrent time: /) },
      { role: "assistant", content: "Reviewed image" },
    ]);
    expect(JSON.stringify(history)).not.toContain("137,80,78,71");
  });

  it("groups consecutive ordinary messages and stops at a command barrier", async () => {
    const requests: ModelTransportRequest[] = [];
    const { engine, ports } = setup(undefined, async (request) => {
      requests.push(request);
      return generated(`Reply ${requests.length}`);
    });
    enqueue(ports, { chatId: "desktop", submissionId: "s1", text: "First" });
    enqueue(ports, { chatId: "desktop", submissionId: "s2", text: "Second" });
    enqueue(ports, { chatId: "desktop", submissionId: "s3", text: "/review" });
    enqueue(ports, { chatId: "desktop", submissionId: "s4", text: "Later" });

    const first = await engine.resumeChatQueue!({ chatId: "desktop" });
    expect(first.response?.text).toBe("Reply 1");
    expect(first.snapshot.items.map((item) => item.text)).toEqual(["/review", "Later"]);
    expect(JSON.stringify(requests[0]?.options.messages)).toContain("First\\n\\nSecond");

    const command = await engine.resumeChatQueue!({ chatId: "desktop" });
    expect(command.response?.text).toBe("Reply 2");
    expect(command.snapshot.items.map((item) => item.text)).toEqual(["Later"]);
  });

  it("holds a restored slash command instead of running it on resume", async () => {
    const first = setup();
    const queued = enqueue(first.ports, {
      chatId: "desktop",
      submissionId: "s1",
      text: "/review",
    });
    const id = queued.items[0]!.queuedMessageId;
    const restored = setup(first.root);

    const held = await restored.engine.resumeChatQueue!({ chatId: "desktop" });
    expect(held.response).toBeUndefined();
    expect(held.snapshot.items[0]).toMatchObject({ restored: true, queuedMessageId: id });
  });

  it("does not claim or run while an unanswered coach decision owns the chat", async () => {
    const generate = vi.fn(async () => generated("Unexpected"));
    const { engine, ports } = setup(undefined, generate);
    enqueue(ports, { chatId: "desktop", submissionId: "s1", text: "Later" });
    ports.coachDecisions!.appendDecisionRequested({
      turnId: "turn-decision",
      decision: {
        status: "unanswered",
        decisionId: "decision-1",
        chatId: "desktop",
        messageId: "message-1",
        question: "Choose.",
        options: [
          { id: "a", label: "A", description: "A", recommended: true, consequence: "A" },
          { id: "b", label: "B", description: "B", recommended: false, consequence: "B" },
        ],
      },
      toolCallId: "tool-1",
      athleteText: "Question",
      requestedAt: "2026-08-25T00:00:00.000Z",
    });

    const blocked = await engine.resumeChatQueue!({ chatId: "desktop" });
    expect(blocked.response).toBeUndefined();
    expect(blocked.snapshot.items.map((item) => item.text)).toEqual(["Later"]);
    expect(generate).not.toHaveBeenCalled();
  });

  it("fences queue execution behind a paused reset for the same chat", async () => {
    let releaseFlush!: () => void;
    const flushStarted = new Promise<void>((resolve) => {
      releaseFlush = resolve;
    });
    let allowFlush!: () => void;
    const flushGate = new Promise<void>((resolve) => {
      allowFlush = resolve;
    });
    const generate = vi.fn(async (request: ModelTransportRequest) => {
      if (request.options.caller === "flush") {
        releaseFlush();
        await flushGate;
        return generated("Flush complete");
      }
      return generated("Unexpected queue response");
    });
    const { engine, ports } = setup(undefined, generate);
    ports.chatStore.overwriteHistory("desktop", [{ role: "user", content: "Earlier message" }]);
    enqueue(ports, {
      chatId: "desktop",
      submissionId: "submission-1",
      text: "Queued during reset race",
    });

    const reset = engine.resetSession({ chatId: "desktop" });
    await flushStarted;
    const resume = engine.resumeChatQueue!({ chatId: "desktop" });
    await Promise.resolve();
    expect(generate).toHaveBeenCalledTimes(1);
    allowFlush();

    await expect(reset).resolves.toMatchObject({ memoryFlushed: true });
    await expect(resume).resolves.toMatchObject({ snapshot: { items: [] } });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("reconciles a durably projected claimed turn without rerunning it", async () => {
    const generate = vi.fn(async () => generated("Unexpected"));
    const { engine, ports } = setup(undefined, generate);
    const queued = enqueue(ports, {
      chatId: "desktop",
      submissionId: "s1",
      text: "First",
    });
    const id = queued.items[0]!.queuedMessageId;
    ports.chatStore.claimChatQueue!("desktop", "claim-1", "turn-1", [id]);
    ports.transcriptWriter.appendCompletedTurn({
      chatId: "desktop",
      turnId: "turn-1",
      completedAt: "2026-08-25T00:00:00.000Z",
      athleteText: "First",
      coachText: "Done",
    });

    expect(await engine.getChatQueue!({ chatId: "desktop" })).toMatchObject({ items: [] });
    expect(generate).not.toHaveBeenCalled();
  });

  it("keeps a thrown queue claim unchanged while direct chat succeeds", async () => {
    const failure = new Error("terminal queue failure");
    let attempts = 0;
    const generate = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) throw failure;
      return generated("Direct reply");
    });
    const { engine, ports } = setup(undefined, generate);
    enqueue(ports, { chatId: "desktop", submissionId: "s1", text: "Queued" });

    await expect(engine.resumeChatQueue!({ chatId: "desktop" })).rejects.toBe(failure);
    const beforeDirect = await engine.getChatQueue!({ chatId: "desktop" });
    expect(beforeDirect.retryRequired).toMatchObject({
      queuedMessageIds: [beforeDirect.items[0]!.queuedMessageId],
    });

    await expect(engine.chat({ chatId: "desktop", message: "Independent" })).resolves.toEqual({
      text: "Direct reply",
    });
    expect(await engine.getChatQueue!({ chatId: "desktop" })).toEqual(beforeDirect);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("Stop marks only the active claim retry-required and never drains the command behind it", async () => {
    let started!: () => void;
    const active = new Promise<void>((resolve) => {
      started = resolve;
    });
    const generate = vi.fn((request: ModelTransportRequest) => {
      return new Promise<GenerateResult>((_resolve, reject) => {
        started();
        request.options.signal?.addEventListener("abort", () => reject(new Error("stopped")), {
          once: true,
        });
      });
    });
    const { engine, ports } = setup(undefined, generate);
    enqueue(ports, { chatId: "desktop", submissionId: "s1", text: "First" });
    enqueue(ports, { chatId: "desktop", submissionId: "s2", text: "/review" });
    let activeTurnId: string | undefined;
    const running = engine.resumeChatQueue!({ chatId: "desktop" }, (event) => {
      if (event.type === "turn-start") activeTurnId = event.turnId;
    }).catch(() => undefined);
    await active;
    if (activeTurnId === undefined) throw new Error("active turn was not announced");
    await engine.stopChat!({ chatId: "desktop", turnId: activeTurnId });
    await running;

    const snapshot = await engine.getChatQueue!({ chatId: "desktop" });
    expect(snapshot.retryRequired).toMatchObject({
      queuedMessageIds: [snapshot.items[0]!.queuedMessageId],
    });
    expect(snapshot.items.map((item) => item.text)).toEqual(["First", "/review"]);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("completes a claimed turn, keeps follow-ups and keeps the old turns when the desktop crosses the reset hour", async () => {
    const generate = vi.fn(async (request: ModelTransportRequest) => {
      if (request.options.caller === "flush") return generated("Flushed");
      return generated("Fresh reply");
    });
    const { root, engine, ports } = setup(undefined, generate);
    const oldTs = "1998-01-01T00:00:00.000Z";
    mkdirSync(join(root, "sessions"), { recursive: true });
    writeFileSync(
      join(root, "sessions", "desktop.jsonl"),
      `${JSON.stringify({ role: "user", content: "Old question", ts: oldTs })}\n${JSON.stringify({
        role: "assistant",
        content: "Old answer",
        ts: oldTs,
      })}\n`,
      { encoding: "utf8", mode: 0o600 },
    );
    enqueue(ports, {
      chatId: "desktop",
      submissionId: "s1",
      text: "Morning check-in",
    });
    enqueue(ports, {
      chatId: "desktop",
      submissionId: "s2",
      text: "/review",
    });

    const events: TurnEvent[] = [];
    const result = await engine.resumeChatQueue!({ chatId: "desktop" }, (event) =>
      events.push(event),
    );
    if (engine.settle === undefined) throw new Error("engine.settle is unavailable");
    await engine.settle({ chatId: "desktop" });

    expect(result.response?.text).toBe("Fresh reply");
    expect(result.snapshot.retryRequired).toBeUndefined();
    expect(result.snapshot.items.map((item) => item.text)).toEqual(["/review"]);
    expect(events.map((event) => event.type)).toEqual(["turn-start", "final-text"]);
    expect((await ports.chatStore.load("desktop")).messages).toMatchObject([
      { role: "user", content: "Old question" },
      { role: "assistant", content: "Old answer" },
      { role: "user", content: expect.stringContaining("Morning check-in") },
      { role: "assistant", content: "Fresh reply" },
    ]);
  });

  it("completes a claimed turn and keeps follow-ups when a stale-reset fires mid-turn", async () => {
    const generate = vi.fn(async (request: ModelTransportRequest) => {
      if (request.options.caller === "flush") return generated("Flushed");
      return generated("Fresh reply");
    });
    const { root, engine, ports } = setup(undefined, generate);
    const chatId = "telegram:1";
    const oldTs = "1998-01-01T00:00:00.000Z";
    mkdirSync(join(root, "sessions"), { recursive: true });
    writeFileSync(
      join(root, "sessions", `${chatId}.jsonl`),
      `${JSON.stringify({ role: "user", content: "Old question", ts: oldTs })}\n${JSON.stringify({
        role: "assistant",
        content: "Old answer",
        ts: oldTs,
      })}\n`,
      { encoding: "utf8", mode: 0o600 },
    );
    enqueue(ports, { chatId, submissionId: "s1", text: "Morning check-in" });
    enqueue(ports, { chatId, submissionId: "s2", text: "/review" });

    const events: TurnEvent[] = [];
    const result = await engine.resumeChatQueue!({ chatId }, (event) => events.push(event));
    if (engine.settle === undefined) throw new Error("engine.settle is unavailable");
    await engine.settle({ chatId });

    expect(result.response?.text).toBe(
      "Started a fresh session - earlier conversation is archived, and I still have your key details in memory.\n\nFresh reply",
    );
    expect(result.snapshot.retryRequired).toBeUndefined();
    expect(result.snapshot.items.map((item) => item.text)).toEqual(["/review"]);
    expect(events.map((event) => event.type)).toEqual(["turn-start", "final-text"]);
    expect((await ports.chatStore.load(chatId)).messages).toMatchObject([
      { role: "user", content: expect.stringContaining("Morning check-in") },
      { role: "assistant", content: "Fresh reply" },
    ]);
  });

  it("replays and streams turn events to an overlapping resumeChatQueue caller", async () => {
    let announceStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      announceStarted = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const generate = vi.fn(async (request: ModelTransportRequest): Promise<GenerateResult> => {
      request.options.onTextDelta?.("Hel");
      announceStarted();
      await gate;
      request.options.onTextDelta?.("lo");
      return generated("Hello");
    });
    const { engine, ports } = setup(undefined, generate);
    enqueue(ports, { chatId: "desktop", submissionId: "s1", text: "Ping" });

    const firstEvents: TurnEvent[] = [];
    const onFirstEvent = (event: TurnEvent): void => {
      firstEvents.push(event);
    };
    const first = engine.resumeChatQueue!({ chatId: "desktop" }, onFirstEvent);
    let second!: ReturnType<NonNullable<typeof engine.resumeChatQueue>>;
    const secondEvents: TurnEvent[] = [];
    const throwingSubscriber = vi.fn(() => {
      throw new Error("detached subscriber");
    });
    try {
      await started;

      const sameSubscriber = engine.resumeChatQueue!({ chatId: "desktop" }, onFirstEvent);
      expect(sameSubscriber).toBe(first);
      expect(firstEvents.map((event) => event.type)).toEqual(["turn-start", "text_delta"]);

      second = engine.resumeChatQueue!({ chatId: "desktop" }, (event) => secondEvents.push(event));
      expect(second).toBe(first);
      expect(secondEvents).toEqual(firstEvents);

      expect(() =>
        engine.resumeChatQueue!({ chatId: "desktop" }, throwingSubscriber),
      ).not.toThrow();
    } finally {
      release();
      await Promise.allSettled([first]);
    }
    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(secondResult).toBe(firstResult);
    expect(firstResult).toMatchObject({ response: { text: "Hello" }, snapshot: { items: [] } });
    expect(firstEvents.map((event) => event.type)).toEqual([
      "turn-start",
      "text_delta",
      "text_delta",
      "final-text",
    ]);
    expect(secondEvents).toEqual(firstEvents);
    expect(throwingSubscriber).toHaveBeenCalledTimes(4);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("completes cleanly when getChatQueue marks an active claim retry-required mid-stream and no retry runs", async () => {
    let announceStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      announceStarted = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const generate = vi.fn(async (request: ModelTransportRequest): Promise<GenerateResult> => {
      request.options.onTextDelta?.("Working");
      announceStarted();
      await gate;
      return generated("Completed");
    });
    const { engine, ports } = setup(undefined, generate);
    enqueue(ports, { chatId: "desktop", submissionId: "s1", text: "First" });
    enqueue(ports, { chatId: "desktop", submissionId: "s2", text: "/review" });

    const running = engine.resumeChatQueue!({ chatId: "desktop" });
    try {
      await started;

      const midStream = await engine.getChatQueue!({ chatId: "desktop" });
      expect(midStream.retryRequired).toMatchObject({
        queuedMessageIds: [midStream.items[0]!.queuedMessageId],
        status: "retry-required",
      });
    } finally {
      release();
      await Promise.allSettled([running]);
    }
    const finished = await running;
    expect(finished.response?.text).toBe("Completed");
    expect(finished.snapshot.retryRequired).toBeUndefined();
    expect(finished.snapshot.items.map((item) => item.text)).toEqual(["/review"]);
  });
});
