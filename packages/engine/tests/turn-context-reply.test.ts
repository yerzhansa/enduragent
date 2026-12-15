import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { tool, zodSchema } from "ai";
import type { Sport } from "../src/sport.js";
import { createTurnContext, getTurnContext } from "../src/agent/turn-context.js";
import { MAX_TURN_GENERATE_CALLS } from "../src/agent/turn-budget.js";
import { callTool, modeChat, removeModeChats } from "./helpers/mode-chat.js";

afterEach(removeModeChats);

type SeenReply = {
  readonly turnId: string | undefined;
  readonly limits: NonNullable<ReturnType<typeof getTurnContext>>["reply"]["limits"];
};

const inputSchema = zodSchema(z.strictObject({}));

function sportWithProbe(seen: Map<string, SeenReply>): Sport {
  return {
    id: "cycling",
    soul: "",
    skills: {},
    sessionClusterGapMinutes: 30,
    memorySections: [],
    mustPreserveTokens: [],
    intervalsActivityTypes: [],
    athleteProfileSchema: z.object({}),
    tools: () => [
      {
        name: "probe",
        description: "Reads the reply.",
        inputSchema: z.strictObject({}),
        tool: tool({
          description: "Reads the reply.",
          inputSchema,
          execute: async (_input, options) => {
            const context = getTurnContext(options);
            seen.set(context?.chatId ?? "", {
              turnId: context?.turnId,
              limits: context?.reply.limits ?? null,
            });
            return {};
          },
        }),
      },
    ],
  };
}

function limitsOf(reply: SeenReply | undefined) {
  if (reply?.limits == null) throw new Error("the tool got no limits");
  return reply.limits;
}

describe("the reply that a tool runs in (EC-05, FR-017)", () => {
  it("a tool gets the turn id, the stop signal and the budget of its own reply", async () => {
    const seen = new Map<string, SeenReply>();
    const running: string[] = [];
    let finish = (): void => undefined;
    const bothStopped = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const chat = modeChat({
      sport: sportWithProbe(seen),
      preparation: false,
      onCoachCall: async (options) => {
        await callTool(options, "probe", {});
        running.push("reply");
        await bothStopped;
      },
    });
    const replies = ["desktop", "telegram:73"].map((chatId) =>
      chat.agent.chat(chatId, "Hello", undefined, undefined, undefined, `turn-of-${chatId}`),
    );
    await vi.waitFor(() => expect(running).toHaveLength(2));

    const desktop = seen.get("desktop");
    const bot = seen.get("telegram:73");
    expect([desktop?.turnId, bot?.turnId]).toEqual(["turn-of-desktop", "turn-of-telegram:73"]);

    expect(chat.agent.stopChat("desktop", "turn-of-desktop")).toBe(true);
    expect(limitsOf(desktop).signal.aborted).toBe(true);
    expect(limitsOf(bot).signal.aborted).toBe(false);

    for (let call = 1; call < MAX_TURN_GENERATE_CALLS; call++) {
      limitsOf(desktop).budget.chargeGenerateCall();
    }
    expect(() => limitsOf(desktop).budget.chargeGenerateCall()).toThrow(/budget exceeded/u);
    expect(() => limitsOf(bot).budget.chargeGenerateCall()).not.toThrow();

    finish();
    await Promise.allSettled(replies);
  });

  it("has no limits outside a reply", () => {
    const context = createTurnContext({
      language: { language: "en", source: "default", locale: "en" },
      resolvedCs: null,
    });
    expect(context.reply.limits).toBeNull();
  });
});
