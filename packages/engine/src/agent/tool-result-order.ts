import type { ModelMessage } from "ai";

type ToolMessage = Extract<ModelMessage, { role: "tool" }>;
type ToolResults = ToolMessage["content"];

const NO_RESULT_YET = { type: "json", value: { status: "presented" } } as const;

export function withToolResultsAdjacent(messages: readonly ModelMessage[]): ModelMessage[] {
  const results = new Map<string, ToolMessage>();
  for (const message of messages) {
    if (message.role !== "tool") continue;
    for (const part of message.content) {
      if (part.type === "tool-result") results.set(part.toolCallId, message);
    }
  }
  return messages.flatMap((message): ModelMessage[] => {
    if (message.role === "tool") return [];
    if (message.role !== "assistant" || typeof message.content === "string") return [message];
    const calls = message.content.flatMap((part) => (part.type === "tool-call" ? [part] : []));
    const found = new Set(calls.flatMap(({ toolCallId }) => results.get(toolCallId) ?? []));
    const open: ToolResults = calls
      .filter(({ toolCallId }) => !results.has(toolCallId))
      .map(({ toolCallId, toolName }) => ({
        type: "tool-result",
        toolCallId,
        toolName,
        output: NO_RESULT_YET,
      }));
    return [
      message,
      ...found,
      ...(open.length === 0 ? [] : [{ role: "tool" as const, content: open }]),
    ];
  });
}
