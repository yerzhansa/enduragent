import { describe, expect, it } from "vitest";
import {
  createPlanChangeRequestTool,
  planChangeRequestEvents,
} from "../src/agent/plan-change-request-tool.js";
import { createTurnContext } from "../src/agent/turn-context.js";

const activePlan = {
  getPlanningReadModel: async () =>
    ({
      schemaVersion: 1,
      status: "ready",
      asOfDateKey: 19980105,
      plan: { lifecycle: "active" },
    }) as never,
};

async function request(athleteText: string) {
  const context = createTurnContext({
    language: { language: "en", source: "default", locale: "en-GB" },
    resolvedCs: null,
    chatId: "desktop",
    athleteText,
    turnId: "turn-1",
  });
  const tool = createPlanChangeRequestTool({ planning: activePlan });
  const result = await (tool.execute as (input: unknown, options: unknown) => Promise<unknown>)(
    {},
    { toolCallId: "tool-1", experimental_context: context },
  );
  return { result, events: planChangeRequestEvents(context, "turn-1") };
}

describe("request_plan_change", () => {
  it.each([
    { athleteText: "   ", status: "no-text" },
    { athleteText: "a".repeat(2_001), status: "too-long" },
  ])("hands off nothing when the message is $status", async ({ athleteText, status }) => {
    await expect(request(athleteText)).resolves.toEqual({ result: { status }, events: [] });
  });

  it("hands off the athlete's message when it fits a Plan Change check", async () => {
    await expect(request("Make Monday easy")).resolves.toEqual({
      result: { status: "requested" },
      events: [{ type: "plan-change-requested", turnId: "turn-1", text: "Make Monday easy" }],
    });
  });
});
