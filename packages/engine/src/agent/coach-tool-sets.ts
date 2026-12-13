import type { Tool, ToolSet } from "ai";
import { COACH_DECISION_TOOL_NAME } from "./coach-decision-tool.js";
import {
  CONVERSATION_SEARCH_TOOL_NAME,
  createConversationSearchTool,
} from "./conversation-search-tool.js";
import type {
  ConversationSearchPort,
  PlanChangeInReplyPort,
  PlanCreationPort,
  PlanningReadPort,
  WorkoutToolMode,
  WorkoutToolPolicyPort,
} from "../host-ports.js";
import {
  PLAN_CREATION_CHANGE_TOOL_NAME,
  PLAN_CREATION_TOOL_NAME,
  createPlanCreationChangeTool,
  createPlanCreationTool,
} from "./plan-creation-tool.js";
import { PLAN_INTAKE_TOOL_NAME, createPlanIntakeTool } from "./plan-intake-tool.js";
import { PLAN_REFERENCE_TOOL_NAME, createPlanReferenceTool } from "./plan-reference-tool.js";
import {
  PLAN_CHANGE_REQUEST_TOOL_NAME,
  createPlanChangeCheckTool,
  createPlanChangeRequestTool,
} from "./plan-change-request-tool.js";
import type { WorkoutRuleOptions } from "./system-prompt.js";
import { traceToolSet } from "./turn-trace.js";
import type { WorkoutPreparationTurns } from "./workout-preparation.js";

export interface CoachToolSets {
  readonly chat: ToolSet;
  readonly plan: ToolSet;
}

export function assembleCoachToolSets(input: {
  readonly sportTools: ToolSet;
  readonly decisionTool: Tool | undefined;
  readonly planningRead?: PlanningReadPort;
  readonly planChangeInReply?: PlanChangeInReplyPort;
  readonly conversationSearch?: ConversationSearchPort;
  readonly readTool: (name: string, tool: Tool) => Tool;
  readonly planCreation?: PlanCreationPort;
}): CoachToolSets {
  const decision: ToolSet =
    input.decisionTool === undefined ? {} : { [COACH_DECISION_TOOL_NAME]: input.decisionTool };
  const chat: ToolSet = {
    ...input.sportTools,
    ...decision,
    ...(input.planningRead === undefined
      ? {}
      : {
          [PLAN_REFERENCE_TOOL_NAME]: input.readTool(
            PLAN_REFERENCE_TOOL_NAME,
            createPlanReferenceTool({ planning: input.planningRead }),
          ),
          [PLAN_CHANGE_REQUEST_TOOL_NAME]:
            input.planChangeInReply === undefined
              ? createPlanChangeRequestTool({ planning: input.planningRead })
              : createPlanChangeCheckTool({ inReply: input.planChangeInReply }),
        }),
    ...(input.conversationSearch === undefined
      ? {}
      : {
          [CONVERSATION_SEARCH_TOOL_NAME]: input.readTool(
            CONVERSATION_SEARCH_TOOL_NAME,
            createConversationSearchTool({ conversation: input.conversationSearch }),
          ),
        }),
    ...(input.planCreation === undefined
      ? {}
      : {
          [PLAN_CREATION_TOOL_NAME]: createPlanCreationTool({ planCreation: input.planCreation }),
          [PLAN_CREATION_CHANGE_TOOL_NAME]: createPlanCreationChangeTool({
            planCreation: input.planCreation,
          }),
        }),
  };
  return {
    chat: traceToolSet(chat),
    plan: traceToolSet({ ...decision, [PLAN_INTAKE_TOOL_NAME]: createPlanIntakeTool() }),
  };
}

export function toolSetForChat(sets: CoachToolSets, chatId: string): ToolSet {
  return chatId.startsWith("plan:") ? sets.plan : sets.chat;
}

interface WorkoutSetup {
  readonly rules: WorkoutRuleOptions;
  readonly preparation: WorkoutPreparationTurns | undefined;
  readonly holdsText: boolean;
}

export interface ModeTools extends CoachToolSets, WorkoutSetup {}

export interface ChatTools extends WorkoutSetup {
  readonly tools: ToolSet;
}

export type CoachToolModes =
  | ({ readonly kind: "same-for-all" } & ModeTools)
  | {
      readonly kind: "by-policy";
      readonly policy: WorkoutToolPolicyPort;
      readonly modes: Readonly<Record<WorkoutToolMode, ModeTools>>;
    };

export function toolsForChat(sets: CoachToolModes, chatId: string): ChatTools {
  const isPlan = chatId.startsWith("plan:");
  const set =
    sets.kind === "same-for-all" ? sets : sets.modes[isPlan ? "none" : sets.policy.modeFor(chatId)];
  return {
    tools: toolSetForChat(set, chatId),
    rules: set.rules,
    preparation: isPlan ? undefined : set.preparation,
    holdsText: !isPlan && set.holdsText,
  };
}

export function assembledToolNames(sets: CoachToolModes): readonly string[] {
  const all = sets.kind === "same-for-all" ? [sets] : Object.values(sets.modes);
  return Object.freeze([...new Set(all.flatMap(({ chat }) => Object.keys(chat)))]);
}
