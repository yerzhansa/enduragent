import { tool, zodSchema } from "ai";
import { AnswerCheckTextSchema, type TurnEvent } from "@enduragent/coach-contract";
import { z } from "zod";
import type {
  PlanChangeCheckResult,
  PlanChangeInReplyPort,
  PlanningReadPort,
} from "../host-ports.js";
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

interface Checked {
  readonly result: Promise<PlanChangeCheckResult>;
  attempt: number;
}

const checkedIn = new WeakMap<TurnContext, Checked>();

export function createPlanChangeCheckTool(input: { readonly inReply: PlanChangeInReplyPort }) {
  return tool({
    description:
      "Check a change of the active Plan's training that the athlete asks for, in any words: one ride, a day, a week, or a limit. Call it with no arguments, once in a reply. The check runs now, reads the athlete's newest message, and compares it with the active Plan. When that message answers your question about a change, the check also reads the earlier request. It never changes the Plan: only the athlete's approval on the card does. While a Plan is active, never change its planned workouts with intervals.icu tools, and never say that the Plan changed. After status card, say in one or two short sentences what the card below changes, and that nothing changes until the athlete approves it. After status unclear, ask the question in your own words and make no card; call this tool again when the athlete answers. After status not-possible, say why in plain words and offer what could work. After status one-at-a-time, say which change is still waiting, and that the athlete must approve it or keep the Plan first. After status paused, say that Plan changes are paused until the training data syncs again. After status no-plan, say there is no active Plan to change and offer to start Plan creation. After status failed, say that the check did not work, and that the athlete can ask again. After status too-long, ask for the change in a shorter message. After status no-text, ask the athlete to type the change. After status unavailable, say Plan changes are made on the Coach page of the Enduragent desktop app.",
    inputSchema: zodSchema(z.object({}).strict()),
    execute: async (_input: Record<string, never>, options: unknown) => {
      const context = getTurnContext(options);
      const limits = context?.reply.limits;
      if (context === undefined || limits == null) return { status: "unavailable" as const };
      const { athleteText: text, turnId } = context;
      if (!/\S/u.test(text)) return { status: "no-text" as const };
      if (!AnswerCheckTextSchema.safeParse(text).success) return { status: "too-long" as const };
      const attempt = limits.budget.attempts();
      const before = checkedIn.get(context);
      if (before === undefined) {
        const result = input.inReply.check({ turnId, text, ...limits });
        checkedIn.set(context, { result, attempt });
        return result;
      }
      const sameAttempt = before.attempt === attempt;
      before.attempt = attempt;
      const result = await before.result;
      return sameAttempt && result.status === "card"
        ? { status: "one-at-a-time" as const, waitingTitle: result.title }
        : result;
    },
  });
}

export function planChangeAskedIn(context: TurnContext): boolean {
  return requestedIn.has(context) || checkedIn.has(context);
}

export function planChangeRequestEvents(context: TurnContext, turnId: string): TurnEvent[] {
  return requestedIn.has(context)
    ? [{ type: "plan-change-requested", turnId, text: context.athleteText }]
    : [];
}
