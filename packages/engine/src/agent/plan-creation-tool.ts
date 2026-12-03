import { tool, zodSchema } from "ai";
import type { TurnEvent } from "@enduragent/coach-contract";
import { z } from "zod";
import type { PlanCreationPort } from "../host-ports.js";
import { getTurnContext, type TurnContext } from "./turn-context.js";

export const PLAN_CREATION_TOOL_NAME = "start_plan_creation";

const openedIn = new WeakSet<TurnContext>();

export function createPlanCreationTool(input: { readonly planCreation: PlanCreationPort }) {
  return tool({
    description:
      "Open Plan creation in the athlete's Enduragent desktop Chat: the same questions as /plan, which build a Draft the athlete reviews and approves before anything is saved. Call it with no arguments whenever the athlete asks, in any words, for a training plan, a new or different Plan, or to build, make, start or replace one. Do not write a plan, a plan outline or sample weeks yourself. After status opened, say in one short sentence that Plan creation is open and its first question is waiting; never say a Plan was made, saved, changed or sent. After status unavailable, say Plans are made in Chat in the Enduragent desktop app, with /plan.",
    inputSchema: zodSchema(z.object({}).strict()),
    execute: async (_input: Record<string, never>, options: unknown) => {
      const context = getTurnContext(options);
      if (context?.chatId !== "desktop") return { status: "unavailable" as const };
      const result = await input.planCreation.open();
      if (result.status === "opened") openedIn.add(context);
      return result;
    },
  });
}

export function turnEndEvents(context: TurnContext, turnId: string): TurnEvent[] {
  const selection = context.planReference.selection;
  return [
    ...(selection === null ? [] : [{ type: "plan-reference" as const, turnId, selection }]),
    ...(openedIn.has(context) ? [{ type: "plan-creation-opened" as const, turnId }] : []),
  ];
}
