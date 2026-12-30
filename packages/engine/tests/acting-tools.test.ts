import type { Tool } from "ai";
import { describe, expect, it, vi } from "vitest";
import {
  createPlanCreationChangeTool,
  createPlanCreationTool,
  type PlanCreationChange,
} from "../src/agent/plan-creation-tool.js";
import { createPlanChangeCheckTool } from "../src/agent/plan-change-request-tool.js";
import { createPlanIntakeTool } from "../src/agent/plan-intake-tool.js";
import { createTurnBudget } from "../src/agent/turn-budget.js";
import { createTurnContext } from "../src/agent/turn-context.js";
import type {
  PlanChangeCheckResult,
  PlanCreationChangeResult,
  PlanCreationOpenResult,
} from "../src/host-ports.js";

async function acts(tool: Tool, input: object, chatId = "desktop"): Promise<boolean> {
  const context = createTurnContext({
    language: { language: "en", source: "default", locale: "en-GB" },
    resolvedCs: null,
    chatId,
    turnId: "turn-1",
    athleteText: "Make Monday easy",
  });
  context.reply.limits = { signal: new AbortController().signal, budget: createTurnBudget(() => 0) };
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
});
