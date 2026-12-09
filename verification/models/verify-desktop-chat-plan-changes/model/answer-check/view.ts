// View for /statechart: Plan Change Answer Check DB vs UI dock lifecycle.
type Vars = Record<string, unknown>;

export const title = "Plan Change Answer Check lifecycle (server DB vs UI dock)";

export const state = (v: Vars) => {
  if (v.aiCheckFiredWithoutAi === true) return "AI check action fired without AI readiness";
  if (v.retryStaleLoop === true) return "Infinite Retry loop (DB ready, UI error)";
  if (v.staleConfirmed === true) return "Stale Plan version confirmed";
  if (v.dbCheck === "previewed") return "Plan Change preview created";
  if (v.dbCheck === "busy" && v.crashedInBusy === true) {
    return v.recoveredAfterCrash === true
      ? "Stuck busy after restart"
      : "Interrupted by daemon crash";
  }
  if (v.dbCheck === "busy") return "Checking answer";
  if (v.dbCheck === "ready" && v.uiError === true) {
    return "Confirm rejected (DB ready, UI faked error)";
  }
  if (v.dbCheck === "ready") {
    return v.dbPlanVersion !== v.checkSourceVersion
      ? "Answer ready (Plan changed to v2)"
      : "Answer ready to confirm";
  }
  if (v.dbCheck === "error") return "Check failed (retryable)";
  return "No pending answer check";
};

export const group = (v: Vars) => {
  if (v.dbCheck === "none") return "idle";
  if (v.dbCheck === "busy") return "busy";
  if (v.dbCheck === "previewed") return "done";
  return "review";
};

export const colors = {
  idle: "teal",
  busy: "yellow",
  review: "blue",
  done: "purple",
};

const STEP: Record<string, string> = {
  OnboardingBecomesReady: "AI provider setup completes (canDrain becomes true)",
  OnboardingLosesProvider: "AI provider disconnects or requires repair (canDrain becomes false)",
  SubmitTextCheck: "athlete submits typed Plan Change request",
  TryAiCheckActionWithoutAi: "athlete attempts AI check submit, edit Continue, or Retry while ~canDrain",
  TranslatorReady: "answer check finishes with understood intent",
  TranslatorFails: "answer check fails with retryable error",
  DaemonCrashesDuringCheck: "daemon crashes while answer check is busy",
  DaemonRecoversOnStartup: "daemon restarts and runs pending-check recovery",
  PlanChangesExternally: "active Plan version advances before confirm",
  ConfirmCheckSucceeds: "athlete clicks Confirm",
  ConfirmCheckRejectedByPreviewIntent: "Confirm is rejected by preview validation (DB rolls back)",
  ConfirmCheckTransportError: "Confirm call fails with transport error (DB stays ready)",
  ClickRetryOnUiError: "athlete clicks Retry on error card",
  CancelCheck: "athlete cancels the answer check",
  Done: "answer check stays finished",
};

export const step = (action: string) => STEP[action] ?? action;
