import { asSchema, safeValidateTypes } from "@ai-sdk/provider-utils";
import { createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import type {
  CanUseTool,
  HookCallback,
  HookCallbackMatcher,
  McpSdkServerConfigWithInstance,
  Options,
} from "@anthropic-ai/claude-agent-sdk";
import type { ModelMessage, ToolSet } from "ai";
import { z } from "zod";

import { CLAUDE_CLI_ROUTE, ToolCallLog } from "../tool-call-log.js";
import { markTurnToolFailure } from "../turn-context.js";

export const CLAUDE_CLI_MCP_SERVER_NAME = "coach";
export const CLAUDE_CLI_TOOL_PREFIX = `mcp__${CLAUDE_CLI_MCP_SERVER_NAME}__`;

const HOOK_TIMEOUT_SECONDS = 5;

export type CoachToolInputSchema = Record<string, unknown> | z.ZodType;

export interface CoachToolDefinition {
  name: string;
  description: string;
  inputSchema: CoachToolInputSchema;
  handler: (args: Record<string, unknown>, extra: unknown) => Promise<CoachToolResult>;
}

export interface CoachToolResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface CoachToolContext {
  readonly messages: ModelMessage[];
  readonly signal?: AbortSignal;
  readonly context?: unknown;
  readonly onToolRun?: () => void;
}

function passthroughSchema(): CoachToolInputSchema {
  return z.looseObject({});
}

function toolInputSchema(tool: ToolSet[string]): CoachToolInputSchema {
  try {
    const jsonSchema = asSchema(tool.inputSchema).jsonSchema;
    const converted = z.fromJSONSchema(jsonSchema as never, { defaultTarget: "draft-7" });
    const shape = (converted as { shape?: Record<string, unknown> }).shape;
    if (shape !== undefined && Object.keys(shape).length > 0) return shape;
  } catch {
    return passthroughSchema();
  }
  return passthroughSchema();
}

function textResult(text: string, isError?: boolean): CoachToolResult {
  return isError === true
    ? { content: [{ type: "text", text }], isError: true }
    : { content: [{ type: "text", text }] };
}

export function buildCoachToolDefinitions(
  tools: ToolSet,
  ctx: CoachToolContext,
  log = new ToolCallLog(CLAUDE_CLI_ROUTE, ctx.messages),
): CoachToolDefinition[] {
  return Object.entries(tools).map(([name, tool]) => ({
    name,
    description: tool.description ?? name,
    inputSchema: toolInputSchema(tool),
    handler: async (args: Record<string, unknown>): Promise<CoachToolResult> => {
      const toolCallId = log.nextCallId();
      if (typeof tool.execute !== "function") {
        markTurnToolFailure(ctx.context, name);
        return textResult(`Tool "${name}" is not executable`, true);
      }
      const validation = await safeValidateTypes({
        value: args,
        schema: asSchema(tool.inputSchema),
      });
      if (!validation.success) {
        markTurnToolFailure(ctx.context, name);
        return textResult(
          `Invalid arguments for tool "${name}": ${validation.error.message}`,
          true,
        );
      }
      try {
        ctx.onToolRun?.();
        const result = await tool.execute(validation.value, {
          ...log.callOptions(toolCallId),
          abortSignal: ctx.signal,
          experimental_context: ctx.context,
        });
        return textResult(log.answer(toolCallId, name, result));
      } catch (err) {
        markTurnToolFailure(ctx.context, name);
        return textResult(err instanceof Error ? err.message : String(err), true);
      }
    },
  }));
}

export interface CoachToolSurface {
  readonly server: McpSdkServerConfigWithInstance;
  readonly toolNames: string[];
  readonly hooks: NonNullable<Options["hooks"]>;
}

function hookThatNotes(note: () => void): HookCallbackMatcher[] {
  const callback: HookCallback = async () => {
    note();
    return {};
  };
  return [{ hooks: [callback], timeout: HOOK_TIMEOUT_SECONDS }];
}

export function buildCoachToolSurface(tools: ToolSet, ctx: CoachToolContext): CoachToolSurface {
  const log = new ToolCallLog(CLAUDE_CLI_ROUTE, ctx.messages);
  const definitions = buildCoachToolDefinitions(tools, ctx, log);
  const server = createSdkMcpServer({
    name: CLAUDE_CLI_MCP_SERVER_NAME,
    tools: definitions as never,
  });
  return {
    server,
    toolNames: definitions.map((definition) => `${CLAUDE_CLI_TOOL_PREFIX}${definition.name}`),
    hooks: {
      PostToolBatch: hookThatNotes(() => log.messageEnded()),
      PreCompact: hookThatNotes(() => log.sessionShortened()),
    },
  };
}

export function buildCanUseTool(allowed: readonly string[]): CanUseTool {
  const permitted = new Set(allowed);
  return async (toolName, input) =>
    permitted.has(toolName)
      ? { behavior: "allow", updatedInput: input }
      : { behavior: "deny", message: `${toolName} is not permitted` };
}
