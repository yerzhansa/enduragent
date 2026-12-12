import { afterEach, describe, expect, it } from "vitest";
import { asSchema } from "ai";
import type { GenerateOptions } from "../src/sport.js";
import { cyclingSport } from "@enduragent/sport-cycling";
import {
  CONFIRMATION_GATE_RULES,
  staticRuleBlocks,
  STEP_BUDGET_RULES,
  WORKOUT_PREPARATION_RULES,
} from "../src/agent/system-prompt.js";
import { callTool, desktopPolicy, modeChat, removeModeChats } from "./helpers/mode-chat.js";

afterEach(removeModeChats);

async function coachCall(
  input: Parameters<typeof modeChat>[0],
  chatId: string,
): Promise<GenerateOptions> {
  const chat = modeChat(input);
  await chat.agent.chat(chatId, "Make me a Plan");
  const call = chat.coachCalls[0];
  if (call === undefined) throw new Error(`no reply ran for ${chatId}`);
  return call;
}

async function toolTexts(options: GenerateOptions): Promise<[string, string][]> {
  return Promise.all(
    Object.entries(options.tools ?? {}).map(async ([name, tool]): Promise<[string, string]> => {
      const schema = await asSchema(tool.inputSchema).jsonSchema;
      return [name, `${tool.description ?? ""}\n${JSON.stringify(schema)}`];
    }),
  );
}

describe("what the Coach reads in each chat", () => {
  it.each([
    { chat: "the desktop Chat", chatId: "desktop", input: { policy: desktopPolicy } },
    { chat: "the desktop bot", chatId: "telegram:73", input: { policy: desktopPolicy } },
    { chat: "a chat with no workout tools", chatId: "cli", input: { policy: desktopPolicy } },
    { chat: "the npm bot", chatId: "73", input: {} },
    { chat: "a host with no card", chatId: "cli", input: { preparation: false } },
    { chat: "a Plan chat", chatId: "plan:1", input: { policy: desktopPolicy } },
  ])(
    "no tool text tells the athlete to type /plan or /feedback: $chat",
    async ({ chatId, input }) => {
      const call = await coachCall(input, chatId);
      const texts = await toolTexts(call);
      expect(texts.length).toBeGreaterThan(0);
      for (const [name, text] of [...texts, ["system", call.system ?? ""] as const]) {
        expect(text, name).not.toMatch(/(?<![\w/])\/(?:plan|feedback)\b/u);
      }
    },
  );

  it("points to Chat and Calendar when Plan creation cannot open here", async () => {
    const call = await coachCall({ policy: desktopPolicy }, "telegram:73");
    expect(call.tools?.start_plan_creation?.description).toMatch(/ask in Chat or use Calendar/u);
  });

  it("the review-card text sends Plan workouts to the Plan Change tool", async () => {
    const call = await coachCall({ policy: desktopPolicy }, "desktop");
    const rules = cardRules(call);
    expect(Object.keys(call.tools ?? {})).toContain("request_plan_change");
    expect(rules).toMatch(/workout of the active Plan[^.]*call request_plan_change/u);
    expect(rules).toMatch(/never put it on the workout card/u);
  });

  it("keeps one card and asks before it replaces that card (FR-013, US2.8)", async () => {
    const rules = cardRules(await coachCall({ policy: desktopPolicy }, "desktop"));
    expect(rules).toMatch(/one workout card waits at a time/u);
    expect(rules).toMatch(/ask if the new one should replace it/u);
    expect(rules).toMatch(/Use replace only after the athlete agrees/u);
  });

  it("gives the card text to no other chat", async () => {
    for (const [input, chatId] of [
      [{ policy: desktopPolicy }, "telegram:73"],
      [{ policy: desktopPolicy }, "cli"],
      [{}, "desktop"],
      [{ preparation: false }, "desktop"],
    ] as const) {
      expect((await coachCall(input, chatId)).system).not.toContain("# Workout Card");
    }
  });

  it("the rules of a chat with no workout tools name none", async () => {
    const call = await coachCall({ policy: desktopPolicy }, "cli");
    const rules = staticRuleBlocks(cyclingSport.sessionClusterGapMinutes, { workoutMode: "none" });
    for (const block of rules) expect(call.system).toContain(block);
    expect(rules.join("\n")).toContain("# Calendar Workouts");
    expect(rules.join("\n")).not.toMatch(/intervals_(?:create|update|delete)_|prepare_workout/u);
    for (const other of [WORKOUT_PREPARATION_RULES, CONFIRMATION_GATE_RULES, STEP_BUDGET_RULES])
      expect(call.system).not.toContain(other);
  });

  it("tells the workout check that a Plan change went to the Plan Change tool", async () => {
    const chat = modeChat({
      policy: desktopPolicy,
      onCoachCall: async (options) => {
        await expect(callTool(options, "request_plan_change", {})).resolves.toEqual({
          status: "requested",
        });
      },
    });
    await chat.agent.chat("desktop", "Make Thursday's ride easier");
    expect(chat.checks.map((check) => check.system)).toEqual([
      expect.stringContaining("plan_change_requested=yes"),
    ]);

    const plain = modeChat({ policy: desktopPolicy });
    await plain.agent.chat("desktop", "Add an easy hour today");
    expect(plain.checks.map((check) => check.system)).toEqual([
      expect.not.stringContaining("plan_change_requested"),
    ]);
  });
});

function cardRules(call: GenerateOptions): string {
  const text = call.system ?? "";
  const start = text.indexOf("# Workout Card");
  if (start === -1) throw new Error("the prompt has no workout card rules");
  return text.slice(start, text.indexOf("\n\n---\n\n", start));
}
