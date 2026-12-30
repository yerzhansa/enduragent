import { tool, zodSchema } from "ai";
import {
  PlanCreationBaselineSchema,
  PlanCreationFtpChoiceSchema,
  PlanCreationLimitRuleSchema,
  type TurnEvent,
} from "@enduragent/coach-contract";
import { z } from "zod";
import type { PlanCreationPort } from "../host-ports.js";
import { getTurnContext, markActed, type TurnContext } from "./turn-context.js";

export const PLAN_CREATION_TOOL_NAME = "start_plan_creation";
export const PLAN_CREATION_CHANGE_TOOL_NAME = "change_plan_creation";

const halfHours = (min: number, max: number) => z.number().min(min).max(max).multipleOf(0.5);
const CivilDateSchema = z.iso.date();

const PlanCreationChangeSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("week").describe("Change the usual week: only the fields the athlete named"),
      weeklyHoursLimit: halfHours(1, 30).optional(),
      longestWorkoutHours: halfHours(1, 8).optional(),
      mode: z.enum(["fixed", "flexible"]).optional(),
      usableWeekdays: z
        .array(z.number().int().min(1).max(7))
        .min(1)
        .max(7)
        .optional()
        .describe("ISO weekdays, 1 is Monday"),
      baseline: PlanCreationBaselineSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("add-limit").describe("Add one thing to plan around"),
      rule: PlanCreationLimitRuleSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("remove-limit").describe("Remove one thing to plan around"),
      rule: PlanCreationLimitRuleSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("overrides").describe("Change the start date, FTP or hard days; null resets"),
      start: CivilDateSchema.nullable().optional(),
      ftp: PlanCreationFtpChoiceSchema.nullable().optional(),
      maxHardSessionsPerWeek: z
        .union([z.literal(1), z.literal(2), z.literal(3)])
        .nullable()
        .optional(),
    })
    .strict(),
]);
export type PlanCreationChange = z.infer<typeof PlanCreationChangeSchema>;

const openedIn = new WeakSet<TurnContext>();

export function createPlanCreationTool(input: { readonly planCreation: PlanCreationPort }) {
  return tool({
    description:
      "Open Plan creation on the Coach page of the athlete's Enduragent desktop app. It opens with three inputs, the goal, the usual week and anything to plan around, then shows a live Draft the athlete reviews and activates; nothing is saved before that. Call it with no arguments whenever the athlete asks, in any words, for a training plan, a new or different Plan, or to build, make, start or replace one. Do not write a plan, a plan outline or sample weeks yourself. After status opened with draftReady false, say in one short sentence that Plan creation is open below. After status opened with draftReady true, the Draft is already built: say in one short sentence that the Draft is ready below and that pressing Activate Plan under it makes it their Plan. Never say a Plan was made, saved, changed, activated or sent. After status unavailable, say Plans are made in the Enduragent desktop app: ask in Chat or use Calendar.",
    inputSchema: zodSchema(z.object({}).strict()),
    execute: async (_input: Record<string, never>, options: unknown) => {
      const context = getTurnContext(options);
      if (context?.chatId !== "desktop") return { status: "unavailable" as const };
      const result = await input.planCreation.open();
      if (result.status === "opened") {
        openedIn.add(context);
        markActed(options);
      }
      return result;
    },
  });
}

export function createPlanCreationChangeTool(input: { readonly planCreation: PlanCreationPort }) {
  return tool({
    description:
      "Change one input of the Plan creation open on the Coach page of the athlete's Enduragent desktop app when the athlete asks in words: the usual week, one thing to plan around, the start date, the FTP or the number of hard days. Send exactly one typed change per call, with only the values the athlete stated; never guess a value. The Draft rebuilds by itself. After status changed, say in one short sentence what changed and, when draftReady is true, that pressing Activate Plan under the Draft makes it their Plan; never say a Plan was activated. After status no-creation, offer to start Plan creation. After status rejected, say the change did not fit and ask the athlete to change it in the card. After status unavailable, say Plans are made on the Coach page of the Enduragent desktop app.",
    inputSchema: zodSchema(z.object({ change: PlanCreationChangeSchema }).strict()),
    execute: async ({ change }: { change: PlanCreationChange }, options: unknown) => {
      const context = getTurnContext(options);
      if (context?.chatId !== "desktop") return { status: "unavailable" as const };
      const result = await input.planCreation.change(change);
      if (result.status === "changed") {
        openedIn.add(context);
        markActed(options);
      }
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
