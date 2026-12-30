import { randomUUID } from "node:crypto";
import type { Tool } from "ai";
import type { GenerateResult } from "../sport.js";
import type { TurnBudget } from "./turn-budget.js";
import type {
  Preparation,
  PendingWorkoutSet,
  PreparationResult,
  WorkoutPreparationPort,
} from "../workout-change-sets.js";
import { getTurnContext, markActed, type TurnContext } from "./turn-context.js";

const MAX_PRE_STAGE_PREPARATION_ATTEMPTS = 3;

export interface WorkoutPreparationSession {
  inspect(): Promise<WorkoutPreparationAttempt>;
  complete(input: { finishReason: GenerateResult["finishReason"]; budget: TurnBudget }): void;
  fail(): void;
  failAttempt(): void;
  close(): Promise<void>;
}

export type WorkoutPreparationAttempt =
  | { readonly kind: "untouched"; readonly pendingProposalObserved: boolean }
  | { readonly kind: "prepared" }
  | { readonly kind: "declined" }
  | { readonly kind: "failed" };

type PreparationPhase =
  | { readonly kind: "untouched"; readonly pendingProposalObserved: boolean }
  | { readonly kind: "pre_stage_error" }
  | { readonly kind: "declined"; readonly allowRetry: boolean }
  | { readonly kind: "staged"; readonly failureCountAtStaging: number }
  | { readonly kind: "tainted" };

type PreparationTurn = {
  readonly attempt: { readonly attemptId?: string };
  phase: PreparationPhase;
  completion: { kind: "pending" | "failed" } | { kind: "completed"; budget: TurnBudget };
  closed: boolean;
  settled: boolean;
  inFlightPreparation: boolean;
  preStageAttempts: number;
  hadUnrelatedToolError: boolean;
  submittedToHost: boolean;
  calls: Promise<unknown>[];
};

function attemptForPhase(phase: PreparationPhase): WorkoutPreparationAttempt {
  switch (phase.kind) {
    case "untouched":
      return { kind: "untouched", pendingProposalObserved: phase.pendingProposalObserved };
    case "staged":
      return { kind: "prepared" };
    case "declined":
    case "pre_stage_error":
      return { kind: "declined" };
    case "tainted":
      return { kind: "failed" };
  }
}

function isPreparationClosed(phase: PreparationPhase): boolean {
  return (
    phase.kind === "staged" ||
    phase.kind === "tainted" ||
    (phase.kind === "declined" && !phase.allowRetry)
  );
}

export class WorkoutPreparationTurns {
  private preparationToolName: string | undefined;
  private readonly turns = new WeakMap<TurnContext, PreparationTurn>();

  constructor(private readonly port: WorkoutPreparationPort) {}

  async read(options: unknown): Promise<PendingWorkoutSet> {
    const context = getTurnContext(options);
    const turn = context === undefined ? undefined : this.turns.get(context);
    if (context === undefined || turn === undefined || turn.closed || turn.settled)
      return { kind: "unavailable", reason: "Workout preparation is unavailable for this turn." };
    const result = await this.port.readPending({ chatId: context.chatId });
    if (turn.phase.kind === "untouched" && result.kind === "pending") {
      turn.phase = { kind: "untouched", pendingProposalObserved: true };
    }
    return result;
  }

  begin(context: TurnContext, signal: AbortSignal): WorkoutPreparationSession {
    const turn: PreparationTurn = {
      attempt: this.port.namesAttempts === true ? { attemptId: randomUUID() } : {},
      phase: { kind: "untouched", pendingProposalObserved: false },
      completion: { kind: "pending" },
      closed: false,
      settled: false,
      inFlightPreparation: false,
      preStageAttempts: 0,
      hadUnrelatedToolError: false,
      submittedToHost: false,
      calls: [],
    };
    this.turns.set(context, turn);
    return {
      inspect: () => this.inspect(context),
      complete: ({ finishReason, budget }) => {
        budget.checkDeadline();
        if (turn.completion.kind !== "failed") {
          const finished =
            finishReason === "stop" ||
            (finishReason === "tool-calls" && turn.phase.kind === "staged");
          turn.completion =
            finished && !signal.aborted ? { kind: "completed", budget } : { kind: "failed" };
        }
      },
      fail: () => {
        turn.phase = { kind: "tainted" };
        turn.completion = { kind: "failed" };
      },
      failAttempt: () => {
        if (turn.phase.kind === "untouched" && !this.attemptedPreparation(turn, context)) return;
        turn.phase = { kind: "tainted" };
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
      turn.completion.kind === "failed" ||
      isPreparationClosed(turn.phase)
    ) {
      return { kind: "refused", message: "Workout preparation is unavailable for this turn." };
    }
    if (preparation.kind === "incomplete") {
      turn.phase = { kind: "declined", allowRetry: false };
      turn.completion = { kind: "failed" };
      turn.submittedToHost = true;
      return this.port.prepare({
        chatId: context.chatId,
        turnId: context.turnId,
        ...turn.attempt,
        preparation,
      });
    }
    turn.submittedToHost = true;
    const result = await this.port.prepare({
      chatId: context.chatId,
      turnId: context.turnId,
      ...turn.attempt,
      preparation,
    });
    if (turn.phase.kind === "tainted") {
      return result;
    }
    if (result.kind === "prepared") {
      markActed(options);
      turn.phase = { kind: "staged", failureCountAtStaging: context.toolExecution.failureCount };
    } else if (result.kind === "refused") {
      turn.phase = { kind: "declined", allowRetry: true };
    } else {
      turn.phase = { kind: "tainted" };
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
            turn.inFlightPreparation ||
            isPreparationClosed(turn.phase) ||
            ++turn.preStageAttempts > MAX_PRE_STAGE_PREPARATION_ATTEMPTS
          ) {
            turn.phase = { kind: "tainted" };
            turn.completion = { kind: "failed" };
            return Promise.resolve({
              kind: "refused",
              message: "Submit the complete workout set once per turn.",
            });
          }
          turn.inFlightPreparation = true;
        }
        const recordToolError = (): void => {
          if (turn.phase.kind === "staged" || turn.phase.kind === "tainted") {
            turn.phase = { kind: "tainted" };
            turn.completion = { kind: "failed" };
            return;
          }
          if (isPreparation) {
            turn.phase = { kind: "pre_stage_error" };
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
    if (
      turn.phase.kind === "staged" &&
      context.toolExecution.failureCount > turn.phase.failureCountAtStaging
    ) {
      turn.phase = { kind: "tainted" };
      turn.completion = { kind: "failed" };
    } else if (turn.phase.kind === "untouched" && this.attemptedPreparation(turn, context)) {
      turn.phase = { kind: "pre_stage_error" };
      turn.completion = { kind: "failed" };
    }
    return attemptForPhase(turn.phase);
  }

  private async settle(context: TurnContext, signal: AbortSignal): Promise<void> {
    const turn = this.turns.get(context);
    if (turn === undefined || turn.closed) return;
    turn.closed = true;
    await this.inspect(context);
    turn.settled = true;
    if (
      turn.phase.kind !== "staged" &&
      this.attemptedPreparation(turn, context) &&
      !turn.submittedToHost
    ) {
      turn.phase = { kind: "tainted" };
      turn.completion = { kind: "failed" };
      await this.port.prepare({
        chatId: context.chatId,
        turnId: context.turnId,
        ...turn.attempt,
        preparation: {
          kind: "incomplete",
          reason: "The complete workout proposal could not be prepared.",
        },
      });
    }
    const cleanPhase =
      (turn.phase.kind === "staged" &&
        context.toolExecution.failureCount === turn.phase.failureCountAtStaging) ||
      (turn.phase.kind === "untouched" &&
        context.toolExecution.failureCount === 0 &&
        !turn.hadUnrelatedToolError);
    await this.port.settleTurn({
      chatId: context.chatId,
      turnId: context.turnId,
      ...turn.attempt,
      outcome:
        turn.completion.kind === "completed" &&
        turn.completion.budget.remainingMs() > 0 &&
        !signal.aborted &&
        cleanPhase
          ? "commit"
          : "abandon",
    });
  }
}
