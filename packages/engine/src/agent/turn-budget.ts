import { stepCountIs, type StopCondition, type ToolSet } from "ai";

export const DEFAULT_TOOL_CALL_LIMIT = 10;
export const MAX_TURN_GENERATE_CALLS = 40;
export const MAX_TURN_GENERATE_ATTEMPTS = 4;
export const TURN_WALL_CLOCK_MS = 10 * 60_000;

export type BudgetExceededKind = "generate_calls" | "generate_attempts" | "wall_clock";

export class TurnBudgetExceededError extends Error {
  readonly kind: BudgetExceededKind;
  constructor(kind: BudgetExceededKind, detail: string) {
    super(detail);
    this.name = "TurnBudgetExceededError";
    this.kind = kind;
  }
}

export type ToolCallLimit = "none";

export interface ToolLoopBound {
  readonly stopWhen: StopCondition<ToolSet>[];
  readonly maxSteps: number;
}

export function toolLoopBound(limit: ToolCallLimit | undefined): ToolLoopBound {
  return limit === "none"
    ? { stopWhen: [], maxSteps: Number.POSITIVE_INFINITY }
    : { stopWhen: [stepCountIs(DEFAULT_TOOL_CALL_LIMIT)], maxSteps: DEFAULT_TOOL_CALL_LIMIT };
}

export interface TurnBudget {
  readonly toolLoop: ToolLoopBound;
  chargeGenerateCall(): void;
  chargeAttempt(): void;
  attempts(): number;
  checkDeadline(): void;
  remainingMs(): number;
}

export function createTurnBudget(now: () => number, toolCallLimit?: ToolCallLimit): TurnBudget {
  const turnStart = now();
  let generateCalls = 0;
  let attempts = 0;
  return {
    toolLoop: toolLoopBound(toolCallLimit),
    chargeGenerateCall() {
      generateCalls++;
      if (generateCalls > MAX_TURN_GENERATE_CALLS) {
        throw new TurnBudgetExceededError(
          "generate_calls",
          `Per-turn generate-call budget exceeded (${MAX_TURN_GENERATE_CALLS}).`,
        );
      }
    },
    chargeAttempt() {
      attempts++;
      if (attempts > MAX_TURN_GENERATE_ATTEMPTS) {
        throw new TurnBudgetExceededError(
          "generate_attempts",
          `Per-turn generate-attempt budget exceeded (${MAX_TURN_GENERATE_ATTEMPTS}).`,
        );
      }
    },
    attempts: () => attempts,
    checkDeadline() {
      if (now() - turnStart >= TURN_WALL_CLOCK_MS) {
        throw new TurnBudgetExceededError(
          "wall_clock",
          `Per-turn wall-clock deadline exceeded (${TURN_WALL_CLOCK_MS}ms).`,
        );
      }
    },
    remainingMs() {
      return Math.max(0, TURN_WALL_CLOCK_MS - (now() - turnStart));
    },
  };
}
