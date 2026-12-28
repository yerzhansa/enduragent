import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { ModelTransportDecorator } from "@enduragent/engine";
import type { CoreDeps, MemorySectionSpec, Sport, ToolRegistration } from "../src/index.js";
import { bundledAcceptedCatalog } from "../src/model-catalog.js";

import { baseAgentConfig } from "../../engine/tests/helpers/base-agent-config.js";

const runningSections: readonly MemorySectionSpec[] = [
  { name: "running-profile", description: "VDOT, easy pace, recent race times" },
  { name: "running-equipment", description: "Shoes, watch, footstrike notes" },
  { name: "running-history", description: "Injuries, mileage history, peak weeks" },
];

const stubRunningSport: Sport = {
  id: "running",
  soul: "",
  skills: {},
  sessionClusterGapMinutes: 30,
  memorySections: runningSections,
  mustPreserveTokens: () => ["VDOT"],
  intervalsActivityTypes: ["Run", "TrailRun"],
  athleteProfileSchema: z.object({}),
  tools: (_deps: CoreDeps): readonly ToolRegistration[] => {
    return [];
  },
};

describe("Core is sport-agnostic — CoachAgent constructs and chats with a non-cycling Sport", () => {
  let tempHome: string;
  let origHome: string | undefined;
  let dataDir: string;

  beforeEach(() => {
    tempHome = mkdtempSync(join(tmpdir(), "cc-sport-agnostic-"));
    origHome = process.env.HOME;
    process.env.HOME = tempHome;
    dataDir = join(tempHome, ".running-coach");
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(join(dataDir, "memory"), { recursive: true });
    vi.resetModules();
  });

  afterEach(() => {
    process.env.HOME = origHome;
    rmSync(tempHome, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("constructs CoachAgent with stubRunningSport and round-trips a chat through a mocked codex LLM", async () => {
    const complete = vi.fn(async () => ({
      text: "ack from running-coach",
      toolCalls: [],
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
      },
      stopReason: "stop" as const,
    }));

    const { CoachAgent } = await import("../src/agent/coach-agent.js");
    const decorator: ModelTransportDecorator = () => ({
      generate: async () => {
        const result = await complete();
        return {
          text: result.text,
          toolCalls: [],
          finishReason: "stop",
          usage: {
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            inputTokenDetails: { noCacheTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
            outputTokenDetails: { textTokens: 0, reasoningTokens: 0 },
          },
          steps: 1,
        };
      },
    });
    const agent = new CoachAgent(stubRunningSport, baseAgentConfig(dataDir), {
      catalog: bundledAcceptedCatalog(),
      modelTransportDecorator: decorator,
    });
    const response = await agent.chat({ chatId: "running-test", message: "hi" });

    expect(response).toEqual({ text: "ack from running-coach" });
    expect(complete).toHaveBeenCalledTimes(1);
  });
});
