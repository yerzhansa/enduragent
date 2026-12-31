import type { ModelMessage } from "ai";
import type { ToolCall } from "../sport/shown-sections.js";

export interface ToolRoute {
  readonly idPrefix: string;
  readonly maxAnswerBytes: number;
  bytesOf(answer: string): number;
}

export const CODEX_APP_ROUTE: ToolRoute = {
  idPrefix: "codex-agent",
  maxAnswerBytes: 11_500,
  bytesOf: (answer) => Buffer.byteLength(JSON.stringify(answer)),
};

export const CLAUDE_CLI_ROUTE: ToolRoute = {
  idPrefix: "claude-cli",
  maxAnswerBytes: 40_000,
  bytesOf: (answer) => Buffer.byteLength(answer),
};

const ROUTES = new Map([
  ["codex-agent", CODEX_APP_ROUTE],
  ["claude-cli", CLAUDE_CLI_ROUTE],
]);

const UNTRUSTED_ENVELOPE_MAX_BYTES = 500;

let calls = 0;

function answerText(result: unknown): string {
  return typeof result === "string" ? result : JSON.stringify(result);
}

const fits = (route: ToolRoute, answer: string, reservedBytes = 0): boolean =>
  route.bytesOf(answer) + reservedBytes <= route.maxAnswerBytes;

export function answerFitsThrough(provider: string, answer: unknown): boolean {
  const route = ROUTES.get(provider);
  return route === undefined || fits(route, answerText(answer), UNTRUSTED_ENVELOPE_MAX_BYTES);
}

export class ToolCallLog {
  private seen: ModelMessage[] = [];
  private notSeenYet: ModelMessage[] = [];

  constructor(
    private readonly route: ToolRoute,
    private readonly sent: readonly ModelMessage[],
  ) {}

  nextCallId(): string {
    calls += 1;
    return `${this.route.idPrefix}-${calls}`;
  }

  callOptions(toolCallId: string): Pick<ToolCall, "answerFits"> & {
    toolCallId: string;
    messages: ModelMessage[];
  } {
    return {
      toolCallId,
      messages: [...this.sent, ...this.seen],
      answerFits: (result) => fits(this.route, answerText(result), UNTRUSTED_ENVELOPE_MAX_BYTES),
    };
  }

  answer(toolCallId: string, toolName: string, result: unknown): string {
    const value = answerText(result);
    if (fits(this.route, value)) {
      this.notSeenYet.push({
        role: "tool",
        content: [{ type: "tool-result", toolCallId, toolName, output: { type: "text", value } }],
      });
    }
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
