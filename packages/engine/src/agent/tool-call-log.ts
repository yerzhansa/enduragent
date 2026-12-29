import type { ModelMessage } from "ai";

let calls = 0;

export class ToolCallLog {
  private readonly messages: ModelMessage[];

  constructor(
    private readonly idPrefix: string,
    sent: readonly ModelMessage[],
  ) {
    this.messages = [...sent];
  }

  nextCallId(): string {
    calls += 1;
    return `${this.idPrefix}-${calls}`;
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
