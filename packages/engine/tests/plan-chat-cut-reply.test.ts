import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TurnEvent } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it } from "vitest";
import { createCoachEngine } from "../src/index.js";
import type { ModelTransportDecorator } from "../src/host-ports.js";
import type { GenerateResult, Sport } from "../src/sport.js";
import { baseAgentConfig } from "./helpers/base-agent-config.js";

const CHAT = "plan:intake-1";
const HALF = "Your goal is clear. Next, tell me how many";

const sport: Sport = {
  id: "cycling",
  soul: "",
  skills: {},
  sessionClusterGapMinutes: 30,
  memorySections: [],
  mustPreserveTokens: [],
  intervalsActivityTypes: [],
  athleteProfileSchema: {} as never,
  tools: () => [],
};

let dataDir: string;
afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

async function answerIn(finishReason: GenerateResult["finishReason"]) {
  dataDir = mkdtempSync(join(tmpdir(), "plan-chat-cut-"));
  const base = baseAgentConfig(dataDir);
  const decorator: ModelTransportDecorator = () => ({
    async generate({ options }) {
      await options.tools?.record_plan_intake?.execute?.(
        { goal: "Ride 100 km in June" },
        { toolCallId: "call-1", messages: [], experimental_context: options.context },
      );
      options.onTextDelta?.(HALF);
      return {
        text: HALF,
        toolCalls: [],
        finishReason,
        usage: {
          inputTokens: 1,
          outputTokens: 1,
          totalTokens: 2,
          inputTokenDetails: { noCacheTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
          outputTokenDetails: { textTokens: 1, reasoningTokens: 0 },
        },
        steps: 2,
      };
    },
  });
  const engine = createCoachEngine({
    sport,
    ports: { ...base, modelTransportDecorator: decorator },
  });
  const events: TurnEvent[] = [];
  const answer = await engine
    .chat({ chatId: CHAT, message: "I want to ride 100 km." }, (event) => events.push(event))
    .catch((error: unknown) => error);
  const turnId = events.find((event) => event.type === "turn-start")?.turnId ?? "";
  await engine.commitPlanChatTurn?.({ chatId: CHAT, turnId });
  return { answer, events, saved: (await base.chatStore.load(CHAT)).messages };
}

describe("a reply in a Plan chat", () => {
  it("that was cut off gives no Plan facts, and nothing of it is saved as finished", async () => {
    const { answer, events, saved } = await answerIn("length");
    expect(answer).toBeInstanceOf(Error);
    expect(answer).not.toHaveProperty("planIntakePatch");
    expect(events.at(-1)).toMatchObject({ type: "error", kind: "reply-cut" });
    expect(events.map(({ type }) => type)).not.toContain("final-text");
    expect(saved).toEqual([]);
  });

  it("that is whole gives the facts and is saved once the Plan keeps it", async () => {
    const { answer, saved } = await answerIn("stop");
    expect(answer).toMatchObject({ text: HALF, planIntakePatch: { goal: "Ride 100 km in June" } });
    expect(saved).toHaveLength(2);
  });
});
