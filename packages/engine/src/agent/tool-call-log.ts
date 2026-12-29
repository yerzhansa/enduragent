import type { ModelMessage } from "ai";

export class ToolCallLog {
  private readonly messages: ModelMessage[];
  private calls = 0;

  constructor(
    private readonly idPrefix: string,
    sent: readonly ModelMessage[],
  ) {
    this.messages = [...sent];
  }

  nextCallId(): string {
    this.calls += 1;
    return `${this.idPrefix}-${this.calls}`;
  }

  seenByModel(): ModelMessage[] {
    return [...this.messages];
  }

  answer(toolCallId: string, toolName: string, result: unknown): string {
    const value = typeof result === "string" ? result : JSON.stringify(result);
    this.messages.push({
      role: "tool",
      content: [{ type: "tool-result", toolCallId, toolName, output: { type: "text", value } }],
    });
    return value;
  }
}
