// View for /statechart: Desktop Chat Coach Decision lifecycle, split readiness, and spend-cap/retry recovery.
type Vars = Record<string, unknown>;

export const title =
  "Desktop Chat Coach Decision lifecycle, split readiness (canDrain), stop/retry recovery, spend-cap resume, and history erase";

export const state = (v: Vars) => {
  if (v.answeredWithoutCanDrain === true) return "Answered/resumed decision without canDrain";
  if (v.spunIdleWithoutCanDrain === true) return "Idle saved choice spinning without canDrain";
  if (v.strandedIdleOnReady === true) return "Idle saved choice not resumed when setupReady became true";
  if (v.deadlockedOnRetry === true) return "Permanent spinner deadlock (no Retry button)";
  if (v.capLiftResumeDropped === true) return "Spend cap lifted but resume dropped";
  if (v.strandedAfterErase === true) return "History erase stranded the saved choice (spinner, no Retry)";
  if (v.forgotPersistedDecision === true) return "Client wiped decision (daemon still holds it)";
  if (v.danglingStoppedTurn === true) return "Stopped continuation left dangling interrupted turn";
  if (v.answeredWhileBusy === true) return "Answered while streaming or busy";
  if (v.mutatedSavedAnswer === true) return "Saved answer mutated";
  if (v.clientDecision === "completed") {
    return v.actionTaskInFlight === true
      ? "Decision completed (finally still running)"
      : "Decision completed";
  }
  if (v.clientDecision === "answered_pending") {
    if (v.chatStreaming === true) return "Continuing Coach response for saved choice";
    if (v.decisionError === "spend_refusal") {
      return v.actionTaskInFlight === true
        ? "Spend-cap refusal (finally still running)"
        : "Spend-cap refusal (awaiting cap lift)";
    }
    if (v.decisionError === "failure") {
      return v.actionTaskInFlight === true
        ? "Continuation failed/stopped (finally still running)"
        : v.canDrain === false
          ? "Continuation failed/stopped (no AI; Retry disabled)"
          : "Continuation failed/stopped (Retry visible)";
    }
    if (v.decisionPhase === "idle") {
      return "Saved choice idle (no AI; not spinning, resumes on setupReady)";
    }
    return "Recovering saved choice";
  }
  if (v.clientDecision === "unanswered") {
    if (v.canDrain === false) return "Decision unanswered (no AI; options disabled, Skip enabled)";
    return v.chatStreaming === true
      ? "Decision unanswered (background stream active)"
      : "Coach Decision waiting for athlete choice";
  }
  return v.canDrain === false
    ? "No active Coach Decision (AI not connected)"
    : "No active Coach Decision";
};

export const group = (v: Vars) => {
  if (v.clientDecision === "completed") return "done";
  if (v.clientDecision === "answered_pending") {
    if (v.chatStreaming === true) return "continuing";
    return v.decisionPhase === "idle" ? "waiting" : "recovering";
  }
  if (v.clientDecision === "unanswered") return "prompt";
  return "idle";
};

export const colors = {
  idle: "teal",
  prompt: "blue",
  continuing: "purple",
  waiting: "gray",
  recovering: "orange",
  done: "tan",
};

const STEP: Record<string, string> = {
  OnboardingBecomesReady: "setupReady becomes TRUE (canDrain = TRUE; resume() runs)",
  OnboardingLosesProvider: "AI provider removed or needs repair (canDrain = FALSE)",
  BootLoadsSavedChoiceWhileNotReady: "boot loads persisted saved choice while canDrain = FALSE",
  CoachRequestsDecisionClean: "Coach asks athlete a Decision cleanly",
  CoachRequestsDecisionProtocolFault: "Coach persists Decision, then stream hits protocol fault",
  AnswerDecisionOptA: "athlete selects Option A",
  StartBackgroundChatStream: "background chat stream starts",
  EndBackgroundChatStream: "background chat stream ends",
  AttemptMutateSavedAnswer: "stale request attempts to change saved answer to Option B",
  ContinuationCompletesEnterFinally: "continuation completes and enters finally",
  StopDecisionContinuationEnterFinally: "athlete clicks Stop during continuation",
  ContinuationFailsEnterFinally: "continuation fails with transport error",
  ContinuationRefusedSpendCapEnterFinally: "continuation refused by spend cap",
  ActionTaskFinallyFinishes: "finally finishes and clears decisionActionTask",
  RetryDecisionClicked: "athlete clicks Retry Decision",
  CapLiftedTriggered: "spend cap is lifted (capLifted())",
  HistoryErasedRefresh: "athlete erases older history; historyErased() re-reads and resumes",
};

export const step = (action: string) => STEP[action] ?? action;
