import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cyclingSport } from "@enduragent/sport-cycling";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FreeCoachBlockedHold } from "../src/free-coach-port.js";
import type { EngineHostPorts } from "../src/host-ports.js";
import { createCoachEngine } from "../src/index.js";
import type { GenerateResult, Sport } from "../src/sport.js";
import { baseAgentConfig } from "./helpers/base-agent-config.js";
import { recordingFreeCoachPort } from "./helpers/free-coach-engine.js";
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

function setup() {
  const root = mkdtempSync(join(tmpdir(), "engine-free-coach-hold-"));
  roots.push(root);
  const base = baseAgentConfig(root, {
    provider: "enduragent-free",
    model: "vendor/free-coach-model",
    apiKey: "synthetic-placeholder",
  });
  let blocked: FreeCoachBlockedHold | null = "billing";
  const { port } = recordingFreeCoachPort({});
  const generate = vi.fn(async () => generated("Ride easy."));
  let sequence = 0;
  const ports: EngineHostPorts = {
    ...base,
    transcriptWriter: base.chatStore as unknown as EngineHostPorts["transcriptWriter"],
    randomId: () => `id-${++sequence}`,
    modelTransportDecorator: () => ({ generate }),
    aiAccess: {
      configured: () => true,
      identity: () => ({ provider: "enduragent-free", access: "free-key-1" }),
    },
    freeCoach: { ...port, blockedHold: () => blocked },
  };
  const engine = createCoachEngine({ sport: cyclingSport as unknown as Sport, ports });
  enqueue(ports, { chatId: "desktop", submissionId: "submission-1", text: "Plan my week." });
  return {
    engine,
    generate,
    unblock: () => {
      blocked = null;
    },
  };
}

describe("a Free Coach hold before a message is claimed", () => {
  it("holds the message with no request, also after a recheck", async () => {
    const { engine, generate } = setup();
    for (const request of [
      { chatId: "desktop" },
      { chatId: "desktop", recheckHeldAi: true as const },
    ]) {
      const result = await engine.resumeChatQueue!(request);
      expect(result.refusal).toEqual({ kind: "ai-failed" });
      expect(result.snapshot.hold).toEqual({
        kind: "ai-failed",
        errorKind: "billing",
        provider: "enduragent-free",
        access: "free-key-1",
      });
    }
    expect(generate).not.toHaveBeenCalled();
  });

  it("sends the message once nothing holds it", async () => {
    const { engine, generate, unblock } = setup();
    await engine.resumeChatQueue!({ chatId: "desktop" });
    unblock();
    const result = await engine.resumeChatQueue!({ chatId: "desktop", recheckHeldAi: true });
    expect(result.refusal).toBeUndefined();
    expect(generate).toHaveBeenCalledOnce();
  });
});
