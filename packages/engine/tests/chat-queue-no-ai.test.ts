import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TurnEvent } from "@enduragent/coach-contract";
import { cyclingSport } from "@enduragent/sport-cycling";
import { createCoachEngine } from "../src/index.js";
import { markProviderAuthFailure } from "../src/provider-auth-failure.js";
import type { EngineHostPorts, ModelTransportRequest } from "../src/host-ports.js";
import type { GenerateResult, Sport } from "../src/sport.js";
import { baseAgentConfig } from "./helpers/base-agent-config.js";

const roots: string[] = [];
const NO_AI = { kind: "no-ai" } as const;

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

function setup(generate: (request: ModelTransportRequest) => Promise<GenerateResult>) {
  const root = mkdtempSync(join(tmpdir(), "engine-chat-queue-no-ai-"));
  roots.push(root);
  const base = baseAgentConfig(root);
  const access = { ready: false };
  const sent: number[] = [];
  let sequence = 0;
  const ports: EngineHostPorts = {
    ...base,
    transcriptWriter: base.chatStore as unknown as EngineHostPorts["transcriptWriter"],
    randomId: () => `id-${++sequence}`,
    modelTransportDecorator: () => ({ generate }),
    aiAccess: { configured: () => access.ready },
    usage: {
      append: (line) => base.usage.append(line),
      messagesSent: (count) => sent.push(count),
    },
  };
  const engine = createCoachEngine({ sport: cyclingSport as unknown as Sport, ports });
  const claim = vi.spyOn(ports.chatStore, "claimChatQueue");
  return { access, sent, claim, engine };
}

function send(engine: ReturnType<typeof setup>["engine"], submissionId: string, text: string) {
  return engine.enqueueChatMessage!({ chatId: "desktop", submissionId, text });
}

describe("waiting messages with no AI", () => {
  it("NoModelCallWithoutAI: a message sent with no AI waits under a no-ai hold", async () => {
    const generate = vi.fn(async () => generated("Done"));
    const { engine, claim, sent } = setup(generate);

    const queued = await send(engine, "submission-1", "Can I ride tomorrow?");
    expect(queued.hold).toEqual(NO_AI);
    expect(queued.items.map((item) => item.text)).toEqual(["Can I ride tomorrow?"]);

    await expect(engine.resumeChatQueue!({ chatId: "desktop" })).resolves.toEqual({
      snapshot: queued,
      refusal: NO_AI,
    });
    expect(claim).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it("NoMessageLost: a message saved before the AI went away shows the no-ai hold on the next read", async () => {
    const { engine, access } = setup(async () => generated("Done"));
    access.ready = true;
    const saved = await send(engine, "submission-1", "Can I ride tomorrow?");
    expect(saved.hold).toBeUndefined();

    access.ready = false;
    const read = await engine.getChatQueue!({ chatId: "desktop" });
    expect(read).toMatchObject({ revision: saved.revision + 1, hold: NO_AI });

    access.ready = true;
    expect(await engine.getChatQueue!({ chatId: "desktop" })).toEqual(read);
  });

  it("WaitingMessageNeverStuck, OneReplyPerMessage, OneTurnAtATime: an AI connecting sends the waiting message once", async () => {
    const generate = vi.fn(async () => generated("Ride easy."));
    const { engine, access, claim, sent } = setup(generate);
    await send(engine, "submission-1", "Can I ride tomorrow?");
    access.ready = true;

    const [first, second] = await Promise.all([
      engine.resumeChatQueue!({ chatId: "desktop" }),
      engine.resumeChatQueue!({ chatId: "desktop" }),
    ]);

    expect(claim).toHaveBeenCalledOnce();
    expect(generate).toHaveBeenCalledOnce();
    expect(first.response?.text).toBe("Ride easy.");
    expect(first.snapshot.items).toEqual([]);
    expect(first.snapshot.hold).toBeUndefined();
    expect(second).toEqual(first);
    expect(sent).toEqual([1]);
  });

  it("MessageSentOnlyWhenSent, NoModelCallWithoutAI: a rejected key records nothing and Retry waits for an AI", async () => {
    let rejecting = true;
    const generate = vi.fn(async () => {
      if (rejecting) throw markProviderAuthFailure(new Error("synthetic key rejected"));
      return generated("Ride easy.");
    });
    const { engine, access, sent } = setup(generate);
    access.ready = true;
    await send(engine, "submission-1", "Can I ride tomorrow?");
    const events: TurnEvent["type"][] = [];

    await expect(
      engine.resumeChatQueue!({ chatId: "desktop" }, (event) => events.push(event.type)),
    ).rejects.toThrow("synthetic key rejected");
    expect(events).toEqual(["turn-start", "error"]);
    expect(sent).toEqual([]);
    const failed = await engine.getChatQueue!({ chatId: "desktop" });
    const claimId = failed.retryRequired?.claimId;
    if (claimId === undefined) throw new Error("Expected a retry claim");

    access.ready = false;
    const callsBefore = generate.mock.calls.length;
    await expect(engine.retryQueuedTurn!({ chatId: "desktop", claimId })).resolves.toEqual({
      snapshot: failed,
      refusal: NO_AI,
    });
    expect(generate).toHaveBeenCalledTimes(callsBefore);

    access.ready = true;
    rejecting = false;
    const retried = await engine.retryQueuedTurn!({ chatId: "desktop", claimId });
    expect(retried.response?.text).toBe("Ride easy.");
    expect(retried.snapshot.items).toEqual([]);
    expect(sent).toEqual([1]);
  });

  it("OneMessageSentEvent: a reply cut off by the network, then Retry, records message_sent once", async () => {
    let cutOff = true;
    const generate = vi.fn(async (request: ModelTransportRequest) => {
      if (!cutOff) return generated("Ride easy.");
      const options = request.options as { onTextDelta?: (delta: string) => void };
      options.onTextDelta?.("Ride");
      throw Object.assign(new Error("synthetic socket reset"), { code: "ECONNRESET" });
    });
    const { engine, access, sent } = setup(generate);
    access.ready = true;
    await send(engine, "submission-1", "Can I ride tomorrow?");

    await expect(engine.resumeChatQueue!({ chatId: "desktop" })).rejects.toThrow(
      "synthetic socket reset",
    );
    expect(sent).toEqual([1]);
    const failed = await engine.getChatQueue!({ chatId: "desktop" });
    const claimId = failed.retryRequired?.claimId;
    if (claimId === undefined) throw new Error("Expected a retry claim");

    cutOff = false;
    const retried = await engine.retryQueuedTurn!({ chatId: "desktop", claimId });
    expect(retried.snapshot.items).toEqual([]);
    expect(sent).toEqual([1]);
  });

  it("NoMessageLost: messages left after a discarded turn wait under the no-ai hold", async () => {
    const { engine, access } = setup(async () => {
      throw markProviderAuthFailure(new Error("synthetic key rejected"));
    });
    access.ready = true;
    await send(engine, "submission-1", "Can I ride tomorrow?");
    await send(engine, "submission-2", "/review");
    await expect(engine.resumeChatQueue!({ chatId: "desktop" })).rejects.toThrow();
    const failed = await engine.getChatQueue!({ chatId: "desktop" });
    const claimId = failed.retryRequired?.claimId;
    if (claimId === undefined) throw new Error("Expected a retry claim");

    access.ready = false;
    const discarded = await engine.discardQueuedTurn!({ chatId: "desktop", claimId });
    expect(discarded.items.map((item) => item.text)).toEqual(["/review"]);
    expect(discarded.hold).toEqual(NO_AI);
  });
});
