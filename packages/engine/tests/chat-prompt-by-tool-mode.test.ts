import { afterEach, describe, expect, it } from "vitest";
import { asSchema } from "ai";
import type { GenerateOptions } from "../src/sport.js";
import { cyclingSport } from "@enduragent/sport-cycling";
import {
  CONFIRMATION_GATE_RULES,
  staticRuleBlocks,
  STEP_BUDGET_RULES,
  UNLIMITED_READ_RULES,
  UNLIMITED_TOOL_CALL_RULES,
  WORKOUT_PREPARATION_RULES,
} from "../src/agent/system-prompt.js";
import { desktopPolicy, modeChat, removeModeChats } from "./helpers/mode-chat.js";

afterEach(removeModeChats);

const desktopHost = { policy: desktopPolicy, ports: { toolCallLimit: "none" } } as const;

const REPLY_SIZE_RULES = [
  /1-3 sentences/u,
  /~50 words/u,
  /~200 words/u,
  /~500–600 words/u,
  /1–2 sentences/u,
  /One Telegram message/u,
  /narrow mobile chat/u,
  /### Footer \(mandatory\)/u,
];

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

  it("sends a Plan change to the card at once, without asking first (FR-017, SC-008)", async () => {
    const rules = cardRules(await coachCall({ policy: desktopPolicy }, "desktop"));
    expect(rules).toMatch(/Call request_plan_change in the same reply/u);
    expect(rules).toMatch(/do not offer options or ask the athlete to confirm the change first/u);
    expect(rules).toMatch(/the check says when the request is unclear/u);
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

  it("gives the desktop app's chats no reply-size rule and keeps every one in Telegram", async () => {
    for (const chatId of ["desktop", "cli"]) {
      const { system } = await coachCall(desktopHost, chatId);
      expect(system).toContain("# Workout Review");
      expect(system).toContain("**Tier B**: default review.");
      for (const rule of REPLY_SIZE_RULES) expect(system, chatId).not.toMatch(rule);
    }
    expect((await coachCall(desktopHost, "plan:1")).system).not.toMatch(/1-3 sentences/u);
    for (const [input, chatId] of [
      [desktopHost, "telegram:73"],
      [{}, "73"],
    ] as const) {
      const { system } = await coachCall(input, chatId);
      for (const rule of REPLY_SIZE_RULES) expect(system, chatId).toMatch(rule);
    }
  });

  it("counts no tool calls for a desktop host, and tells no chat of a count", async () => {
    for (const chatId of ["desktop", "telegram:73", "cli"]) {
      const call = await coachCall(desktopHost, chatId);
      expect(call.maxSteps, chatId).toBe(Number.POSITIVE_INFINITY);
      expect(call.stopWhen, chatId).toEqual([]);
      expect(call.system, chatId).not.toMatch(/10 tool calls/u);
    }
    expect((await coachCall(desktopHost, "telegram:73")).system).toContain(
      UNLIMITED_TOOL_CALL_RULES,
    );
  });

  it("tells a desktop chat that cannot write nothing about calendar writes that ran", async () => {
    const { system } = await coachCall(desktopHost, "cli");
    expect(system).toContain(UNLIMITED_READ_RULES);
    expect(system).not.toContain(UNLIMITED_TOOL_CALL_RULES);
    expect(system).not.toMatch(/calendar write that has run/u);
  });

  it("keeps the 10-call loop and its rule for a host that sets no limit", async () => {
    const call = await coachCall({ preparation: false }, "73");
    expect(call.maxSteps).toBe(10);
    expect(call.stopWhen).toHaveLength(1);
    expect(call.system).toContain(STEP_BUDGET_RULES);
  });

  it("uses today when the athlete names no day, and says the date (US2.1)", async () => {
    const rules = cardRules(await coachCall({ policy: desktopPolicy }, "desktop"));
    expect(rules).toMatch(/names no day, use today/u);
    expect(rules).toMatch(/say the date in your reply/u);
  });
});

function cardRules(call: GenerateOptions): string {
  const text = call.system ?? "";
  const start = text.indexOf("# Workout Card");
  if (start === -1) throw new Error("the prompt has no workout card rules");
  return text.slice(start, text.indexOf("\n\n---\n\n", start));
}
