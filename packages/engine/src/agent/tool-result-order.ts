import type { ModelMessage } from "ai";

function toolCallIds(message: ModelMessage): Set<string> {
  if (message.role !== "assistant" || typeof message.content === "string") return new Set();
  return new Set(
    message.content.flatMap((part) => (part.type === "tool-call" ? [part.toolCallId] : [])),
  );
}

export function withToolResultsAdjacent(messages: readonly ModelMessage[]): ModelMessage[] {
  const ordered: ModelMessage[] = [];
  let waiting = new Set<string>();
  let held: ModelMessage[] = [];
  const release = () => {
    ordered.push(...held);
    held = [];
  };
  for (const message of messages) {
    if (message.role === "tool") {
      ordered.push(message);
      for (const part of message.content) {
        if (part.type === "tool-result") waiting.delete(part.toolCallId);
      }
      if (waiting.size === 0) release();
    } else if (waiting.size > 0 && message.role !== "assistant") {
      held.push(message);
    } else {
      release();
      ordered.push(message);
      waiting = toolCallIds(message);
    }
  }
  release();
  return ordered;
}
