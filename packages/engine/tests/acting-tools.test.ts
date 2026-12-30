import type { Tool } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPlanCreationChangeTool,
  createPlanCreationTool,
  type PlanCreationChange,
} from "../src/agent/plan-creation-tool.js";
import { createPlanChangeCheckTool } from "../src/agent/plan-change-request-tool.js";
import { createPlanIntakeTool } from "../src/agent/plan-intake-tool.js";
import { createTurnBudget } from "../src/agent/turn-budget.js";
import { createTurnContext, type TurnContext } from "../src/agent/turn-context.js";
import type {
  PlanChangeCheckResult,
  PlanCreationChangeResult,
  PlanCreationOpenResult,
} from "../src/host-ports.js";
import type { PreparationResult } from "../src/workout-change-sets.js";
import {
  callTool,
  desktopPolicy,
  easyRide,
  modeChat,
  removeModeChats,
} from "./helpers/mode-chat.js";

afterEach(removeModeChats);

async function actsInAReply(
  name: string,
  input: object,
  preparation: PreparationResult | "broken" = { kind: "prepared", changeCount: 1 },
): Promise<boolean> {
  let marked: boolean | undefined;
  const chat = modeChat({
    policy: desktopPolicy,
    onCoachCall: async (options) => {
      await callTool(options, name, input).catch(() => undefined);
      marked = (options.context as TurnContext).acted.has("test-call");
    },
  });
  if (preparation === "broken") chat.prepare.mockRejectedValue(new Error("no result"));
  else chat.prepare.mockResolvedValue(preparation);
  await chat.agent.chat("desktop", "Make Monday easy").catch(() => undefined);
  if (marked === undefined) throw new Error("the reply called no tool");
  return marked;
}

async function acts(tool: Tool, input: object, chatId = "desktop"): Promise<boolean> {
  const context = createTurnContext({
    language: { language: "en", source: "default", locale: "en-GB" },
    resolvedCs: null,
    chatId,
    turnId: "turn-1",
    athleteText: "Make Monday easy",
  });
  context.reply.limits = {
    signal: new AbortController().signal,
    budget: createTurnBudget(() => 0),
  };
  const options = { toolCallId: "call-1", messages: [], experimental_context: context };
  await tool.execute?.(input as never, options);
  return context.acted.has("call-1");
}

describe("a tool says that it acted only when it did", () => {
  const CARD = {
    status: "card",
    changeId: "change-1",
    title: "An easier ride",
    summary: "Easy Monday",
  } as const;

  it.each<[PlanChangeCheckResult, boolean]>([
    [CARD, true],
    [{ status: "unclear", question: "Which Monday?" }, false],
    [{ status: "not-possible", reason: "The event is too close." }, false],
    [{ status: "one-at-a-time", waitingTitle: "A shorter long ride" }, false],
    [{ status: "no-plan" }, false],
    [{ status: "failed" }, false],
  ])("the check of a Plan change with the result $status", async (result, is) => {
    const tool = createPlanChangeCheckTool({ inReply: { check: async () => result } });
    expect(await acts(tool, {})).toBe(is);
  });

  it.each<[PlanCreationOpenResult, boolean]>([
    [{ status: "opened", outcome: "resumed", draftReady: false }, true],
    [{ status: "unavailable" }, false],
  ])("the start of Plan creation with the result $status", async (result, is) => {
    const planCreation = { open: async () => result, change: vi.fn() };
    expect(await acts(createPlanCreationTool({ planCreation }), {})).toBe(is);
  });

  it.each<[PlanCreationChangeResult, boolean]>([
    [{ status: "changed", draftReady: true }, true],
    [{ status: "no-creation" }, false],
    [{ status: "rejected", reason: "too short" }, false],
  ])("a change of Plan creation with the result $status", async (result, is) => {
    const planCreation = { open: vi.fn(), change: async () => result };
    const change: PlanCreationChange = { kind: "week", weeklyHoursLimit: 6 };
    expect(await acts(createPlanCreationChangeTool({ planCreation }), { change })).toBe(is);
  });

  it("a fact that a Plan chat records", async () => {
    expect(await acts(createPlanIntakeTool(), { goal: "Finish" }, "plan:1")).toBe(true);
  });

  const ADDS_A_RIDE = {
    preparation: {
      kind: "complete",
      changes: [{ kind: "add-cycling", date: "2099-08-01", workout: easyRide }],
    },
  };

  it.each<[string, PreparationResult | "broken", boolean]>([
    ["prepared", { kind: "prepared", changeCount: 1 }, true],
    ["refused", { kind: "refused", message: "The date is in the past." }, false],
    ["incomplete", { kind: "incomplete", message: "A step is missing." }, false],
    ["not known", "broken", false],
  ])("a workout card that is %s", async (_what, preparation, is) => {
    expect(await actsInAReply("prepare_workout_changes", ADDS_A_RIDE, preparation)).toBe(is);
  });

  it.each<[string, string, object, boolean]>([
    ["a note", "memory_write", { type: "daily", content: "- Slept well" }, true],
    ["a note that is refused", "memory_write", { type: "memory", content: "x" }, false],
    ["an event", "ledger_append", { date: "1998-03-03", kind: "decision", text: "Off" }, true],
    ["a look at the notes", "memory_query", { from: "1998-01-01", to: "1998-03-03" }, false],
    ["a look at the waiting card", "get_pending_workout_changes", {}, false],
  ])("%s", async (_what, name, input, is) => {
    expect(await actsInAReply(name, input)).toBe(is);
  });
});
