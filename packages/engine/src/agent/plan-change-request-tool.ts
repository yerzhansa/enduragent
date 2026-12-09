import { tool, zodSchema } from "ai";
import { AnswerCheckTextSchema, type TurnEvent } from "@enduragent/coach-contract";
import { z } from "zod";
import type { PlanningReadPort } from "../host-ports.js";
import { getTurnContext, type TurnContext } from "./turn-context.js";

export const PLAN_CHANGE_REQUEST_TOOL_NAME = "request_plan_change";

const requestedIn = new WeakSet<TurnContext>();

export function createPlanChangeRequestTool(input: { readonly planning: PlanningReadPort }) {
  return tool({
    description:
      "Send the athlete's message to Plan Change on the Coach page of the Enduragent desktop app, where it is checked against the active Plan and shown as a change the athlete confirms. Call it with no arguments whenever the athlete asks, in any words, to change the active Plan's training: one ride, a day, a week, or a limit. While a Plan is active, never change its planned workouts with intervals.icu tools, and never say the Plan changed. After status requested, say in one short sentence that the change is being checked below. After status no-plan, say there is no active Plan to change and offer to start Plan creation. After status too-long, ask for the change in a shorter message. After status no-text, ask the athlete to type the change. After status unavailable, say Plan changes are made on the Coach page of the Enduragent desktop app.",
    inputSchema: zodSchema(z.object({}).strict()),
    execute: async (_input: Record<string, never>, options: unknown) => {
      const context = getTurnContext(options);
      if (context?.chatId !== "desktop") return { status: "unavailable" as const };
      const read = await input.planning.getPlanningReadModel();
      if (read.status !== "ready" || read.plan.lifecycle !== "active")
        return { status: "no-plan" as const };
      if (!/\S/u.test(context.athleteText)) return { status: "no-text" as const };
      if (!AnswerCheckTextSchema.safeParse(context.athleteText).success)
        return { status: "too-long" as const };
      requestedIn.add(context);
      return { status: "requested" as const };
    },
  });
}

export function planChangeRequestEvents(context: TurnContext, turnId: string): TurnEvent[] {
  return requestedIn.has(context)
    ? [{ type: "plan-change-requested", turnId, text: context.athleteText }]
    : [];
}
