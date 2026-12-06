// Plain-English athlete-facing view for reading WorkoutPreparationTurns.tla with /statechart.

interface Vars {
  readonly stage: string;
  readonly prepPhase: string;
  readonly prepCompletion: string;
  readonly finishReason: string;
  readonly correctionProvider: string;
  readonly correctionDelivery: string;
  readonly retried: boolean;
  readonly writesCommitted: boolean;
  readonly aborted: string;
  readonly secondPrepAttempted: boolean;
  readonly postStageError: boolean;
  readonly honestPreStageReply: boolean;
  readonly stagedOnStepLimit: boolean;
  readonly replyOutcome: string;
  readonly settleOutcome: string;
}

export const title = "Coach chat turn retries, workout preparation, and reply verification";

const PROVIDER_LABEL: Record<string, string> = {
  "openai-codex": "OpenAI Codex",
  "claude-cli": "Claude CLI",
  "codex-agent": "Codex Agent",
};

function isProblem(v: Vars): boolean {
  if (v.correctionDelivery === "dropped") return true;
  if (v.aborted !== "none" && v.settleOutcome === "commit") return true;
  if (v.secondPrepAttempted && (v.prepPhase !== "tainted" || v.settleOutcome === "commit")) {
    return true;
  }
  if (v.postStageError && (v.prepPhase !== "tainted" || v.settleOutcome === "commit")) {
    return true;
  }
  if (v.stage === "settled") {
    if (v.aborted === "in-turn" && v.writesCommitted && v.replyOutcome !== "interrupted") {
      return true;
    }
    if (v.honestPreStageReply && v.aborted === "none" && v.replyOutcome !== "valid-reply") {
      return true;
    }
    if (
      v.stagedOnStepLimit &&
      v.aborted === "none" &&
      !v.secondPrepAttempted &&
      !v.postStageError &&
      (v.replyOutcome !== "valid-reply" || v.settleOutcome !== "commit")
    ) {
      return true;
    }
    if (
      v.retried &&
      v.aborted === "none" &&
      !v.writesCommitted &&
      !v.secondPrepAttempted &&
      !v.postStageError &&
      !v.honestPreStageReply &&
      !v.stagedOnStepLimit &&
      v.replyOutcome !== "valid-reply"
    ) {
      return true;
    }
  }
  return false;
}

export const state = (v: Vars): string => {
  if (v.stage === "idle") return "Waiting for athlete message";

  if (v.stage === "retrying") {
    return v.prepPhase === "tainted"
      ? "Retrying after transient error (workout session poisoned)"
      : "Retrying after transient error";
  }

  if (v.stage === "generating") {
    if (v.prepPhase === "tainted") {
      return v.retried
        ? "Coach replying on retry (workout session already failed)"
        : "Coach replying after workout preparation invalidated";
    }
    if (v.prepPhase === "staged") {
      return v.writesCommitted
        ? "Workout proposal staged after saving notes"
        : "Workout proposal staged, coach finishing reply";
    }
    if (v.prepPhase === "pre_stage_error") {
      return "Preparation check failed before staging; coach writing response";
    }
    if (v.writesCommitted) return "Coach saved information and is finishing reply";
    return v.retried ? "Coach replying on retry" : "Coach drafting reply";
  }

  if (v.stage === "verifying") {
    if (v.stagedOnStepLimit) return "Checking reply after staging on final tool step";
    if (v.honestPreStageReply) return "Checking honest blocker explanation";
    if (v.prepPhase === "staged") return "Checking staged workout proposal";
    if (v.prepPhase === "tainted") return "Checking reply on invalidated workout session";
    return "Checking whether reply left a workout request unfinished";
  }

  if (v.stage === "correcting") {
    const provider = PROVIDER_LABEL[v.correctionProvider] ?? "AI provider";
    return v.correctionDelivery === "dropped"
      ? `Correction prompt dropped before reaching ${provider}`
      : `Asking ${provider} to prepare the requested workout`;
  }

  if (v.stage === "completing") {
    if (v.replyOutcome === "prep-failed") {
      return "Reply replaced with preparation failure; finalizing turn";
    }
    if (v.prepPhase === "staged") {
      return "Reply approved; committing staged workout proposal";
    }
    return "Reply approved; finalizing turn";
  }

  // Settled terminal states
  if (v.aborted !== "none" && v.settleOutcome === "commit") {
    return "Stopped turn wrongly committed workout proposal";
  }
  if (v.replyOutcome === "interrupted") {
    return "Turn stopped by athlete (no workout committed)";
  }
  if (v.replyOutcome === "tainted-write-error") {
    return v.aborted === "in-turn"
      ? "Stopped turn misreported as write error"
      : "Turn failed after saving information";
  }
  if (v.replyOutcome === "prep-failed") {
    if (v.retried && !v.secondPrepAttempted && !v.postStageError) {
      return "Clean retry failed because earlier transient error tainted session";
    }
    if (v.honestPreStageReply) {
      return "Honest blocker explanation discarded as preparation failure";
    }
    if (v.stagedOnStepLimit) {
      return "Proposal staged on final tool step discarded and abandoned";
    }
    if (v.correctionDelivery === "dropped") {
      return "Workout request failed after correction prompt was dropped";
    }
    return "Workout preparation rejected and abandoned";
  }
  if (v.stagedOnStepLimit && v.settleOutcome === "abandon") {
    return "Final-step proposal reply shown but staged proposal abandoned";
  }
  if (v.settleOutcome === "commit" && v.prepPhase === "staged") {
    return "Coach reply sent and workout proposal ready for approval";
  }
  if (v.honestPreStageReply) {
    return "Honest blocker explanation sent (nothing staged)";
  }
  return v.aborted === "at-settle"
    ? "Stopped at settlement (staged proposal abandoned)"
    : "Coach reply sent";
};

export const group = (v: Vars): string => {
  if (isProblem(v)) return "problem";
  if (v.stage === "idle") return "ready";
  if (v.stage === "generating" || v.stage === "retrying") return "active";
  if (v.stage === "verifying" || v.stage === "correcting" || v.stage === "completing") {
    return "review";
  }
  return "done";
};

export const colors: Record<string, string> = {
  ready: "tan",
  active: "blue",
  review: "yellow",
  done: "teal",
  problem: "pink",
};

export const step = (action: string, _from: Vars, to: Vars): string => {
  switch (action) {
    case "StartTurn":
      return "you send a chat message";
    case "CommitSideEffectWrite":
      return "coach saves a note or memory update";
    case "PreStageValidationError":
      return "workout preparation rejects invalid input before staging";
    case "StageWorkoutSet":
      return "coach stages a complete workout proposal";
    case "SecondPrepCallAfterStage":
      return "coach tries to submit a second workout proposal in the same turn";
    case "PostStageToolFailure":
      return "a later tool fails after the workout proposal was staged";
    case "RetryableLlmError":
      return "the AI provider returns a temporary error and schedules a retry";
    case "RetryAttemptStarts":
      return "the retry attempt starts";
    case "TerminalErrorAfterWrite":
      return "an unrecoverable error occurs after information was already saved";
    case "AbortDuringTurn":
      return "you stop the reply while the coach is still working";
    case "FinishGenerationStop":
      return "the coach finishes drafting its reply";
    case "FinishGenerationHonestPreStage":
      return "the coach explains the blocker honestly without staging";
    case "FinishGenerationStepLimitAfterStage":
      return "the coach stages the workout on its final tool step";
    case "VerifyRejectsTainted":
      return "reply check rejects the invalidated workout session";
    case "VerifyPreStageError":
      return to.replyOutcome === "valid-reply"
        ? "reply check accepts the honest blocker explanation"
        : "reply check hard-fails the pre-staging error without checking honesty";
    case "VerifyPrepared":
      return to.replyOutcome === "valid-reply"
        ? "reply check accepts the staged workout proposal"
        : "reply check discards the staged proposal because the step limit was reached";
    case "VerifyUntouchedNoPrepNeeded":
      return "reply check confirms no workout proposal is needed";
    case "VerifyUntouchedNeedsCorrection": {
      const provider = PROVIDER_LABEL[to.correctionProvider] ?? "the AI provider";
      return to.correctionDelivery === "dropped"
        ? `reply check sends a correction prompt, but ${provider} drops it`
        : `reply check asks ${provider} to prepare the missing workout proposal`;
    }
    case "FinishCorrectionPass":
      return to.replyOutcome === "valid-reply"
        ? "correction pass stages the workout proposal"
        : "correction pass finishes without staging a proposal";
    case "CompleteAndSettle":
      return to.settleOutcome === "commit"
        ? "turn finishes and commits the proposal for approval"
        : "turn finishes and abandons any pending proposal";
    case "AbortBeforeSettle":
      return to.settleOutcome === "commit"
        ? "you stop right before settlement, yet the proposal still commits"
        : "you stop right before settlement and the proposal is abandoned";
    case "Done":
      return "turn finished";
    default:
      return action;
  }
};
