import type { Tool } from "ai";
import type { GenerateResult } from "../sport.js";
import type { TurnBudget } from "./turn-budget.js";
import type {
  Preparation,
  PendingWorkoutSet,
  PreparationResult,
  WorkoutPreparationPort,
} from "../workout-change-sets.js";
import { getTurnContext, type TurnContext } from "./turn-context.js";

const MAX_PRE_STAGE_PREPARATION_ATTEMPTS = 3;

export interface WorkoutPreparationSession {
  inspect(): Promise<WorkoutPreparationAttempt>;
  complete(input: { finishReason: GenerateResult["finishReason"]; budget: TurnBudget }): void;
  fail(): void;
  close(): Promise<void>;
}

export type WorkoutPreparationAttempt =
  | { readonly kind: "untouched" }
  | { readonly kind: "prepared" }
  | { readonly kind: "declined" }
  | { readonly kind: "failed" };

type PreparationTurn = {
  attempt: WorkoutPreparationAttempt;
  completion: { kind: "pending" | "failed" } | { kind: "completed"; budget: TurnBudget };
  closed: boolean;
  settled: boolean;
  staged: boolean;
  tainted: boolean;
  inFlightPreparation: boolean;
  preStageAttempts: number;
  hadUnrelatedToolError: boolean;
  failureCountAtStaging: number | null;
  submittedToHost: boolean;
  calls: Promise<unknown>[];
};

export class WorkoutPreparationTurns {
  private preparationToolName: string | undefined;
  private readonly turns = new WeakMap<TurnContext, PreparationTurn>();

  constructor(private readonly port: WorkoutPreparationPort) {}

  async read(options: unknown): Promise<PendingWorkoutSet> {
    const context = getTurnContext(options);
    const turn = context === undefined ? undefined : this.turns.get(context);
    if (context === undefined || turn === undefined || turn.closed || turn.settled)
      return { kind: "unavailable", reason: "Workout preparation is unavailable for this turn." };
    return this.port.readPending({ chatId: context.chatId });
  }

  begin(context: TurnContext, signal: AbortSignal): WorkoutPreparationSession {
    const turn: PreparationTurn = {
      attempt: { kind: "untouched" },
      completion: { kind: "pending" },
      closed: false,
      settled: false,
      staged: false,
      tainted: false,
      inFlightPreparation: false,
      preStageAttempts: 0,
      hadUnrelatedToolError: false,
      failureCountAtStaging: null,
      submittedToHost: false,
      calls: [],
    };
    this.turns.set(context, turn);
    return {
      inspect: () => this.inspect(context),
      complete: ({ finishReason, budget }) => {
        budget.checkDeadline();
        if (turn.completion.kind !== "failed") {
          turn.completion =
            finishReason === "stop" && !signal.aborted
              ? { kind: "completed", budget }
              : { kind: "failed" };
        }
      },
      fail: () => {
        turn.tainted = true;
        turn.attempt = { kind: "failed" };
        turn.completion = { kind: "failed" };
      },
      close: () => this.settle(context, signal),
    };
  }

  async submit(preparation: Preparation, options: unknown): Promise<PreparationResult> {
    const context = getTurnContext(options);
    const turn = context === undefined ? undefined : this.turns.get(context);
    if (
      context === undefined ||
      turn === undefined ||
      turn.settled ||
      turn.staged ||
      turn.tainted ||
      turn.completion.kind === "failed"
    ) {
      return { kind: "refused", message: "Workout preparation is unavailable for this turn." };
    }
    if (preparation.kind === "incomplete") {
      turn.attempt = { kind: "declined" };
      turn.completion = { kind: "failed" };
      turn.tainted = true;
    }
    turn.submittedToHost = true;
    const result = await this.port.prepare({
      chatId: context.chatId,
      turnId: context.turnId,
      preparation,
    });
    if (preparation.kind === "incomplete") {
      return result;
    }
    if (result.kind === "prepared" && !turn.tainted) {
      turn.staged = true;
      turn.attempt = { kind: "prepared" };
      turn.failureCountAtStaging = context.toolExecution.failureCount;
    } else if (result.kind === "refused" && !turn.tainted) {
      turn.attempt = { kind: "declined" };
    } else {
      turn.tainted = true;
      turn.attempt = { kind: "failed" };
      turn.completion = { kind: "failed" };
    }
    return result;
  }

  wrap(tool: Tool, isPreparation: boolean, toolName: string): Tool {
    if (isPreparation) this.preparationToolName = toolName;
    const execute = tool.execute;
    if (execute === undefined) return tool;
    return {
      ...tool,
      execute: (input, options) => {
        const context = getTurnContext(options);
        const turn = context === undefined ? undefined : this.turns.get(context);
        if (turn === undefined || turn.closed) {
          return Promise.resolve({ error: "workout_turn_unavailable" });
        }
        if (isPreparation) {
          if (
            turn.staged ||
            turn.tainted ||
            turn.inFlightPreparation ||
            ++turn.preStageAttempts > MAX_PRE_STAGE_PREPARATION_ATTEMPTS
          ) {
            turn.tainted = true;
            turn.attempt = { kind: "failed" };
            turn.completion = { kind: "failed" };
            return Promise.resolve({
              kind: "refused",
              message: "Submit the complete workout set once per turn.",
            });
          }
          turn.inFlightPreparation = true;
        }
        const recordToolError = (): void => {
          if (turn.staged || turn.tainted) {
            turn.tainted = true;
            turn.attempt = { kind: "failed" };
            turn.completion = { kind: "failed" };
            return;
          }
          if (isPreparation) {
            turn.attempt = { kind: "untouched" };
          } else {
            turn.hadUnrelatedToolError = true;
          }
        };
        const call = Promise.resolve()
          .then(() => execute(input, options))
          .then(
            (result) => {
              if (result !== null && typeof result === "object" && "error" in result) {
                recordToolError();
              }
              return result;
            },
            (error: unknown) => {
              recordToolError();
              throw error;
            },
          )
          .finally(() => {
            if (isPreparation) turn.inFlightPreparation = false;
          });
        turn.calls.push(call);
        return call;
      },
    };
  }

  private hasPostStagingFailure(turn: PreparationTurn, context: TurnContext): boolean {
    return (
      turn.staged &&
      turn.failureCountAtStaging !== null &&
      context.toolExecution.failureCount > turn.failureCountAtStaging
    );
  }

  private attemptedPreparation(turn: PreparationTurn, context: TurnContext): boolean {
    return (
      turn.preStageAttempts > 0 ||
      (this.preparationToolName !== undefined &&
        context.toolExecution.failedTools.has(this.preparationToolName))
    );
  }

  private async inspect(context: TurnContext): Promise<WorkoutPreparationAttempt> {
    const turn = this.turns.get(context);
    if (turn === undefined) return { kind: "failed" };
    await Promise.allSettled(turn.calls);
    if (this.hasPostStagingFailure(turn, context)) {
      turn.tainted = true;
      turn.attempt = { kind: "failed" };
      turn.completion = { kind: "failed" };
      return turn.attempt;
    }
    if (
      !turn.staged &&
      this.attemptedPreparation(turn, context) &&
      turn.attempt.kind === "untouched"
    ) {
      turn.tainted = true;
      turn.attempt = { kind: "failed" };
      turn.completion = { kind: "failed" };
    }
    return turn.attempt;
  }

  private async settle(context: TurnContext, signal: AbortSignal): Promise<void> {
    const turn = this.turns.get(context);
    if (turn === undefined || turn.closed) return;
    turn.closed = true;
    await this.inspect(context);
    turn.settled = true;
    if (!turn.staged && this.attemptedPreparation(turn, context) && !turn.submittedToHost) {
      turn.tainted = true;
      turn.completion = { kind: "failed" };
      await this.port.prepare({
        chatId: context.chatId,
        turnId: context.turnId,
        preparation: {
          kind: "incomplete",
          reason: "The complete workout proposal could not be prepared.",
        },
      });
    }
    const cleanOutcome = turn.staged
      ? !this.hasPostStagingFailure(turn, context)
      : !context.toolExecution.failed &&
        !turn.hadUnrelatedToolError &&
        turn.attempt.kind !== "declined";
    await this.port.settleTurn({
      chatId: context.chatId,
      turnId: context.turnId,
      outcome:
        !turn.tainted &&
        turn.completion.kind === "completed" &&
        turn.completion.budget.remainingMs() > 0 &&
        !signal.aborted &&
        cleanOutcome
          ? "commit"
          : "abandon",
    });
  }
}
