import { afterEach, describe, expect, it } from "vitest";
import { cyclingSport } from "@enduragent/sport-cycling";
import type { CoachDecisionReadModel, TurnEvent } from "@enduragent/coach-contract";
import { CONVERSATION_RULES } from "../src/agent/continuous-conversation.js";
import { computeTemplateHash } from "../src/agent/prompt-lineage.js";
import { staticRuleBlocks } from "../src/agent/system-prompt.js";
import type { GenerateOptions } from "../src/sport.js";
import {
  DIRECT_WRITE_TOOLS,
  callTool,
  desktopPolicy,
  easyRide,
  modeChat,
  removeModeChats,
  toolNames,
} from "./helpers/mode-chat.js";

afterEach(removeModeChats);

const REVIEW_TOOLS = ["get_pending_workout_changes", "prepare_workout_changes"];
const TODAY = new Date().toISOString().slice(0, 10);

type Chat = ReturnType<typeof modeChat>;

async function firstCall(chat: Chat, chatId: string): Promise<GenerateOptions> {
  const before = chat.coachCalls.length;
  await chat.agent.chat(chatId, "Add an easy hour today");
  const call = chat.coachCalls[before];
  if (call === undefined) throw new Error(`no reply ran for ${chatId}`);
  return call;
}

function workoutTools(options: GenerateOptions): string[] {
  return toolNames(options).filter(
    (name) => DIRECT_WRITE_TOOLS.includes(name) || REVIEW_TOOLS.includes(name),
  );
}

function hashOf(options: GenerateOptions, rules: Parameters<typeof staticRuleBlocks>[1]): string {
  return computeTemplateHash({
    soul: cyclingSport.soul,
    skills: cyclingSport.skills,
    ruleBlocks: staticRuleBlocks(cyclingSport.sessionClusterGapMinutes, rules),
    toolSchemas: options.tools,
    model: "gpt-5.4",
  });
}

describe("workout tools for each chat (C-008, D-017)", () => {
  it("each chat gets one mode for its tools, its text and its template hash", async () => {
    const chat = modeChat({ policy: desktopPolicy });
    const desktop = await firstCall(chat, "desktop");
    const bot = await firstCall(chat, "telegram:73");
    const other = await firstCall(chat, "cli:default");

    expect(workoutTools(desktop)).toEqual(REVIEW_TOOLS);
    expect(workoutTools(bot)).toEqual([...DIRECT_WRITE_TOOLS].sort());
    expect(workoutTools(other)).toEqual([]);

    const modes = [
      { options: desktop, chatId: "desktop", rules: { workoutMode: "review-card" as const } },
      { options: bot, chatId: "telegram:73", rules: { confirmationGate: true } },
      { options: other, chatId: "cli:default", rules: { workoutMode: "none" as const } },
    ];
    for (const { options, chatId, rules } of modes) {
      for (const block of staticRuleBlocks(cyclingSport.sessionClusterGapMinutes, rules)) {
        expect(options.system).toContain(block);
      }
      expect(chat.lineages.get(chatId)?.templateHash).toBe(hashOf(options, rules));
    }
    expect(new Set([...chat.lineages.values()].map((item) => item.templateHash)).size).toBe(3);
    expect(desktop.system).not.toContain(CONVERSATION_RULES);
  });

  it("asks the policy once for each reply, so one reply never mixes two modes", async () => {
    let calls = 0;
    const chat = modeChat({
      policy: () => (calls++ % 2 === 0 ? "review-card" : "direct-with-confirmation"),
    });
    const first = await firstCall(chat, "desktop");
    expect(chat.modeFor).toHaveBeenCalledTimes(1);
    expect(workoutTools(first)).toEqual(REVIEW_TOOLS);
    expect(chat.lineages.get("desktop")?.templateHash).toBe(
      hashOf(first, { workoutMode: "review-card" }),
    );
  });

  it.each([
    { connected: true, preparation: true, tools: REVIEW_TOOLS },
    { connected: false, preparation: true, tools: REVIEW_TOOLS },
    { connected: true, preparation: false, tools: [] },
    { connected: false, preparation: false, tools: [] },
  ])(
    "never gives a review-card chat a direct write tool (connected $connected, card $preparation)",
    async ({ connected, preparation, tools }) => {
      const chat = modeChat({ policy: () => "review-card", connected, preparation });
      const call = await firstCall(chat, "desktop");
      expect(workoutTools(call)).toEqual(tools);
    },
  );

  it("gives no write tool to a chat whose sport has no workout card", async () => {
    const { workoutPreparation: _noCard, ...sport } = cyclingSport;
    const chat = modeChat({ sport, policy: desktopPolicy });
    for (const chatId of ["desktop", "cli:default"]) {
      expect(workoutTools(await firstCall(chat, chatId))).toEqual([]);
    }
    const bot = await firstCall(chat, "telegram:73");
    expect(workoutTools(bot)).toEqual([...DIRECT_WRITE_TOOLS].sort());
  });

  it.each([
    { host: "has no confirmation", confirmations: false, chatId: "telegram:73" },
    { host: "never asks in that chat", confirmations: true, chatId: "desktop" },
  ])("starts no reply with direct tools when the host $host", async ({ confirmations, chatId }) => {
    const chat = modeChat({ policy: () => "direct-with-confirmation", confirmations });
    await expect(chat.agent.chat(chatId, "Add an easy hour today")).rejects.toThrow(
      /cannot ask for confirmation/u,
    );
    expect(chat.coachCalls).toEqual([]);
    expect(chat.createEvent).not.toHaveBeenCalled();
  });

  it("asks before the bot writes, and keeps the bot out of the workout card", async () => {
    const results: unknown[] = [];
    const events: TurnEvent[] = [];
    const chat = modeChat({
      policy: desktopPolicy,
      onCoachCall: async (options) => {
        const args = { date: TODAY, workout: easyRide };
        results.push(await callTool(options, "intervals_create_workout", args));
      },
    });
    await chat.agent.chat("telegram:73", "Add an easy hour today", undefined, (event) =>
      events.push(event),
    );
    expect(results).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ pendingConfirmation: true }) }),
    ]);
    expect(chat.propose).toHaveBeenCalledTimes(1);
    expect(chat.createEvent).not.toHaveBeenCalled();
    expect(chat.settleTurn).not.toHaveBeenCalled();
    expect(chat.checks).toEqual([]);
    expect(events.map((event) => event.type)).toContain("text_delta");
  });

  it("prepares a set for the review card, and writes nothing", async () => {
    const chat = modeChat({
      policy: desktopPolicy,
      onCoachCall: async (options) => {
        await callTool(options, "prepare_workout_changes", {
          preparation: {
            kind: "complete",
            changes: [
              { kind: "add-cycling", date: TODAY, workout: easyRide, askedDurationMinutes: 45 },
            ],
          },
        });
      },
    });
    await chat.agent.chat("desktop", "Add an easy hour today");
    expect(chat.prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId: "desktop",
        preparation: expect.objectContaining({
          changes: [
            expect.objectContaining({ durationSeconds: 3600, requestedDurationSeconds: 2700 }),
          ],
        }),
      }),
    );
    expect(chat.settleTurn).toHaveBeenCalledWith(expect.objectContaining({ outcome: "commit" }));
    expect(chat.createEvent).not.toHaveBeenCalled();
    expect(chat.propose).not.toHaveBeenCalled();
  });

  it("never asks the policy about a Plan chat", async () => {
    const chat = modeChat({ policy: desktopPolicy });
    const call = await firstCall(chat, "plan:1");
    expect(toolNames(call)).toEqual(["record_plan_intake"]);
    expect(chat.modeFor).not.toHaveBeenCalled();
  });

  it("reports every tool that some chat can get", () => {
    const chat = modeChat({ policy: desktopPolicy });
    expect(chat.assembled()).toEqual(
      expect.arrayContaining([...DIRECT_WRITE_TOOLS, ...REVIEW_TOOLS]),
    );
    expect(new Set(chat.assembled()).size).toBe(chat.assembled().length);
  });

  it("records the mode's template hash for a reply that continues a Coach Question", async () => {
    const chat = modeChat({ policy: desktopPolicy });
    const hashes: string[] = [];
    for (const chatId of ["desktop", "telegram:73"]) {
      const decision = await chat.answerQuestion(chatId);
      hashes.push(continuationHash(decision));
    }
    expect(hashes).toEqual(
      [{ workoutMode: "review-card" as const }, { confirmationGate: true }].map((rules) =>
        hashOf({}, rules),
      ),
    );
  });
});

function continuationHash(decision: CoachDecisionReadModel): string {
  if (decision.status !== "answered" || decision.continuation.status !== "completed") {
    throw new Error("the question has no finished continuation");
  }
  return decision.continuation.lineage?.templateHash ?? "";
}

describe("workout tools with no policy", () => {
  it("gives every chat the direct tools and their confirmation when the host has no card", async () => {
    const chat = modeChat({ preparation: false });
    for (const chatId of ["desktop", "telegram:73", "cli:default"]) {
      const call = await firstCall(chat, chatId);
      expect(workoutTools(call)).toEqual([...DIRECT_WRITE_TOOLS].sort());
      expect(chat.lineages.get(chatId)?.templateHash).toBe(
        hashOf(call, { confirmationGate: true }),
      );
    }
  });

  it("gives every chat today's set review when the host has one", async () => {
    const chat = modeChat();
    for (const chatId of ["desktop", "telegram:73", "cli:default"]) {
      const call = await firstCall(chat, chatId);
      expect(workoutTools(call)).toEqual(REVIEW_TOOLS);
      expect(chat.lineages.get(chatId)?.templateHash).toBe(
        hashOf(call, { confirmationGate: true, workoutPreparation: true }),
      );
    }
  });
});
