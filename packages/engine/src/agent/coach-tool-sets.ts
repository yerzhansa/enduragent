import type { Tool, ToolSet } from "ai";
import { COACH_DECISION_TOOL_NAME } from "./coach-decision-tool.js";
import {
  CONVERSATION_SEARCH_TOOL_NAME,
  createConversationSearchTool,
} from "./conversation-search-tool.js";
import type { ConversationSearchPort, PlanCreationPort } from "../host-ports.js";
import {
  PLAN_CREATION_CHANGE_TOOL_NAME,
  PLAN_CREATION_TOOL_NAME,
  createPlanCreationChangeTool,
  createPlanCreationTool,
} from "./plan-creation-tool.js";
import { PLAN_INTAKE_TOOL_NAME, createPlanIntakeTool } from "./plan-intake-tool.js";
import { PLAN_REFERENCE_TOOL_NAME } from "./plan-reference-tool.js";
import { traceToolSet } from "./turn-trace.js";

export interface CoachToolSets {
  readonly chat: ToolSet;
  readonly plan: ToolSet;
}

export function assembleCoachToolSets(input: {
  readonly sportTools: ToolSet;
  readonly decisionTool: Tool | undefined;
  readonly planReferenceTool: Tool | undefined;
  readonly conversationSearch?: ConversationSearchPort;
  readonly readTool: (name: string, tool: Tool) => Tool;
  readonly planCreation?: PlanCreationPort;
}): CoachToolSets {
  const decision: ToolSet =
    input.decisionTool === undefined ? {} : { [COACH_DECISION_TOOL_NAME]: input.decisionTool };
  const chat: ToolSet = {
    ...input.sportTools,
    ...decision,
    ...(input.planReferenceTool === undefined
      ? {}
      : { [PLAN_REFERENCE_TOOL_NAME]: input.planReferenceTool }),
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
