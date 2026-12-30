import type { ModelMessage } from "ai";

let calls = 0;

export class ToolCallLog {
  private seen: ModelMessage[] = [];
  private notSeenYet: ModelMessage[] = [];

  constructor(
    private readonly idPrefix: string,
    private readonly sent: readonly ModelMessage[],
  ) {}

  nextCallId(): string {
    calls += 1;
    return `${this.idPrefix}-${calls}`;
  }

  seenByModel(): ModelMessage[] {
    return [...this.sent, ...this.seen];
  }

  answer(toolCallId: string, toolName: string, result: unknown): string {
    const value = typeof result === "string" ? result : JSON.stringify(result);
    this.notSeenYet.push({
      role: "tool",
      content: [{ type: "tool-result", toolCallId, toolName, output: { type: "text", value } }],
    });
    return value;
  }

  messageEnded(): void {
    this.seen.push(...this.notSeenYet);
    this.notSeenYet = [];
  }

  sessionShortened(): void {
    this.seen = [];
    this.notSeenYet = [];
  }
}
