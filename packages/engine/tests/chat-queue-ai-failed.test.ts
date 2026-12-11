import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APICallError } from "@ai-sdk/provider";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TurnEvent } from "@enduragent/coach-contract";
import { cyclingSport } from "@enduragent/sport-cycling";
import { createCoachEngine } from "../src/index.js";
import type { EngineHostPorts, ModelTransportRequest } from "../src/host-ports.js";
import type { GenerateResult, Sport } from "../src/sport.js";
import { baseAgentConfig } from "./helpers/base-agent-config.js";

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

function providerError(statusCode: number, body?: unknown): APICallError {
  return new APICallError({
    message: `synthetic ${statusCode}`,
    url: "https://provider.invalid/v1/chat/completions",
    requestBodyValues: {},
    statusCode,
    ...(body === undefined ? {} : { responseBody: JSON.stringify(body), data: body }),
  });
}

interface Route {
  ready: boolean;
  access: string;
}

function setup(
  generate: (request: ModelTransportRequest) => Promise<GenerateResult>,
  root = mkdtempSync(join(tmpdir(), "engine-chat-queue-ai-failed-")),
) {
  if (!roots.includes(root)) roots.push(root);
  const base = baseAgentConfig(root, { provider: "openai", model: "gpt-5.4", apiKey: "sk-test" });
  const route: Route = { ready: true, access: "key-1" };
  const sent: number[] = [];
  let sequence = 0;
  const ports: EngineHostPorts = {
    ...base,
    transcriptWriter: base.chatStore as unknown as EngineHostPorts["transcriptWriter"],
    randomId: () => `id-${root.length}-${++sequence}`,
    modelTransportDecorator: () => ({ generate }),
    aiAccess: {
      configured: () => route.ready,
      identity: () => (route.ready ? { provider: "openai", access: route.access } : null),
    },
    usage: {
      append: (line) => base.usage.append(line),
      messagesSent: (count) => sent.push(count),
    },
  };
  const engine = createCoachEngine({ sport: cyclingSport as unknown as Sport, ports });
  const claim = vi.spyOn(ports.chatStore, "claimChatQueue");
  return { root, route, sent, claim, engine };
}

function send(engine: ReturnType<typeof setup>["engine"], text = "Plan my week.") {
  return engine.enqueueChatMessage!({ chatId: "desktop", submissionId: "submission-1", text });
}

async function failFirstTurn(error: unknown) {
  let rejecting = true;
  const generate = vi.fn(async () => {
    if (rejecting) throw error;
    return generated("Ride easy.");
  });
  const harness = setup(generate);
  await send(harness.engine);
  const events: TurnEvent["type"][] = [];
  await expect(
    harness.engine.resumeChatQueue!({ chatId: "desktop" }, (event) => events.push(event.type)),
  ).rejects.toBe(error);
  expect(events).toEqual(["turn-start", "error"]);
  return {
    ...harness,
    generate,
    accept: () => {
      rejecting = false;
    },
  };
}

describe("a rejected AI key holds the message (ADR-0095 Slice 4)", () => {
  it.each([
    { row: "auth 401", error: providerError(401), errorKind: "auth" },
    { row: "billing 402", error: providerError(402), errorKind: "billing" },
    {
      row: "model 404",
      error: providerError(404, { error: { code: "model_not_found", message: "gone" } }),
      errorKind: "model",
    },
  ])(
    "KeyProblemStaysVisible: a $row puts the message back to waiting under an ai-failed hold",
    async ({ error, errorKind }) => {
      const { engine, sent } = await failFirstTurn(error);

      const held = await engine.getChatQueue!({ chatId: "desktop" });
      expect(held.hold).toEqual({
        kind: "ai-failed",
        errorKind,
        provider: "openai",
        access: "key-1",
      });
      expect(held.retryRequired).toBeUndefined();
      expect(held.items.map((item) => item.text)).toEqual(["Plan my week."]);
      expect(sent).toEqual([]);
    },
  );

  it("NoModelCallWithoutAI: resume with the same key is refused before any claim", async () => {
    const { engine, claim, generate } = await failFirstTurn(providerError(401));
    const held = await engine.getChatQueue!({ chatId: "desktop" });

    await expect(engine.resumeChatQueue!({ chatId: "desktop" })).resolves.toEqual({
      snapshot: held,
      refusal: { kind: "ai-failed" },
    });
    expect(claim).toHaveBeenCalledOnce();
    expect(generate).toHaveBeenCalledOnce();
  });

  it("KeyProblemStaysVisible: the hold survives a restart", async () => {
    const { root } = await failFirstTurn(providerError(401));
    const restarted = setup(async () => generated("Ride easy."), root);

    const read = await restarted.engine.getChatQueue!({ chatId: "desktop" });
    expect(read.hold).toMatchObject({ kind: "ai-failed", errorKind: "auth" });
    await expect(restarted.engine.resumeChatQueue!({ chatId: "desktop" })).resolves.toMatchObject({
      refusal: { kind: "ai-failed" },
    });
  });

  it("WaitingMessageNeverStuck, OneMessageSentEvent: switching AI clears the hold and sends once", async () => {
    const { engine, route, sent, accept } = await failFirstTurn(providerError(401));
    route.access = "key-2";
    accept();

    const read = await engine.getChatQueue!({ chatId: "desktop" });
    expect(read.hold).toBeUndefined();
    const [first, second] = await Promise.all([
      engine.resumeChatQueue!({ chatId: "desktop" }),
      engine.resumeChatQueue!({ chatId: "desktop" }),
    ]);
    expect(first.response?.text).toBe("Ride easy.");
    expect(first.snapshot.items).toEqual([]);
    expect(second).toEqual(first);
    expect(sent).toEqual([1]);
  });

  it("disconnecting the AI turns the ai-failed hold into a no-ai hold", async () => {
    const { engine, route } = await failFirstTurn(providerError(401));
    route.ready = false;

    const read = await engine.getChatQueue!({ chatId: "desktop" });
    expect(read.hold).toEqual({ kind: "no-ai" });
    expect(read.items).toHaveLength(1);
  });

  it("a recheck after adding credit or saving the key again sends once", async () => {
    const billing = await failFirstTurn(providerError(402));
    billing.accept();
    const sent = await billing.engine.resumeChatQueue!({ chatId: "desktop", recheckHeldAi: true });
    expect(sent.response?.text).toBe("Ride easy.");
    expect(billing.sent).toEqual([1]);
  });

  it("a recheck that is rejected again puts the hold back", async () => {
    const { engine, generate } = await failFirstTurn(providerError(401));
    await expect(
      engine.resumeChatQueue!({ chatId: "desktop", recheckHeldAi: true }),
    ).rejects.toThrow();
    expect(generate).toHaveBeenCalledTimes(2);
    const read = await engine.getChatQueue!({ chatId: "desktop" });
    expect(read.hold).toMatchObject({ kind: "ai-failed", errorKind: "auth" });
    await expect(engine.resumeChatQueue!({ chatId: "desktop" })).resolves.toMatchObject({
      refusal: { kind: "ai-failed" },
    });
  });

  it("a Retry that hits a rejected key keeps today's Retry claim", async () => {
    let failure: unknown = Object.assign(new Error("synthetic socket reset"), {
      code: "ECONNRESET",
    });
    const harness = setup(async () => {
      throw failure;
    });
    await send(harness.engine);
    await expect(harness.engine.resumeChatQueue!({ chatId: "desktop" })).rejects.toThrow();
    const claimId = (await harness.engine.getChatQueue!({ chatId: "desktop" })).retryRequired
      ?.claimId;
    if (claimId === undefined) throw new Error("Expected a retry claim");

    failure = providerError(401);
    await expect(harness.engine.retryQueuedTurn!({ chatId: "desktop", claimId })).rejects.toBe(
      failure,
    );
    const read = await harness.engine.getChatQueue!({ chatId: "desktop" });
    expect(read.hold).toBeUndefined();
    expect(read.retryRequired?.claimId).toBe(claimId);
  });

  it("a network failure keeps today's Retry claim and sets no hold", async () => {
    const error = Object.assign(new Error("synthetic socket reset"), { code: "ECONNRESET" });
    const { engine } = await failFirstTurn(error);

    const read = await engine.getChatQueue!({ chatId: "desktop" });
    expect(read.hold).toBeUndefined();
    expect(read.retryRequired).toBeDefined();
  });
});
