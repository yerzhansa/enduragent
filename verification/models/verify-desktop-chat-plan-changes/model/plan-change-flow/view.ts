// View for /statechart: Desktop Chat plan change preview, flexible totals, busy lock, and text routing.
type Vars = Record<string, unknown>;

export const title = "Desktop Chat plan change preview, flexible totals, and text routing";

export const state = (v: Vars) => {
  if (v.textChangeFiredWithoutAi === true) return "AI text Plan Change fired without AI readiness";
  if (v.staleRetrySent === true) return "Retry sent stale Plan version";
  if (v.inFlight === "preview-choice") {
    return v.epoch !== v.inFlightEpoch
      ? "Preview in flight (chat turn bumped epoch)"
      : "Previewing daily Workout choice";
  }
  if (v.inFlight === "apply") {
    return v.epoch !== v.inFlightEpoch
      ? "Applying change (chat turn bumped epoch)"
      : "Applying pending Plan Change";
  }
  if (v.surfaceBusy === true) return "Stuck busy after chat turn";
  if (v.pendingChange === "pending") {
    return v.previewBeforeMin !== v.previewAfterMin
      ? "Pending preview (0 min -> 100 min bug)"
      : "Pending preview ready to confirm";
  }
  if (v.pendingChange === "applied") return "Plan Change applied";
  if (v.textRouting === true && v.surfaceOpen === false) {
    return "Hidden text-routing hijack (no Cancel bar)";
  }
  if (v.surfaceOpen === true) return "Plan Change open (Cancel bar visible)";
  return v.changesPaused === true ? "Chat idle (Plan Changes paused)" : "Chat idle";
};

export const group = (v: Vars) => {
  if (v.inFlight !== "none") return "flight";
  if (v.pendingChange === "applied") return "done";
  if (v.pendingChange === "pending") return "review";
  return "idle";
};

export const colors = {
  idle: "teal",
  flight: "yellow",
  review: "blue",
  done: "purple",
};

const STEP: Record<string, string> = {
  OnboardingBecomesReady: "AI provider setup completes (canDrain becomes true)",
  OnboardingLosesProvider: "AI provider disconnects or requires repair (canDrain becomes false)",
  SyncBecomesStale: "synchronized training becomes older than 24 h",
  OpenPlanChangeFromCalendar: "athlete opens Change in Chat from Calendar",
  ClosePlanChange: "athlete clicks Cancel on the Plan Change bar",
  SubmitTextWhilePaused: "athlete submits text while Plan Changes are paused",
  TryTextPlanChangeWithoutAi: "athlete attempts AI text Plan Change while AI setup is not ready",
  StartChoicePreview: "athlete clicks Review Endurance ride",
  RetryChoicePreview: "athlete retries preview after refresh",
  ChatTurnStartsDuringFlight: "a queued chat turn starts while RPC is in flight",
  FinishChoicePreviewSuccess: "server returns daily-choice preview",
  FinishChoicePreviewRejected: "server rejects the preview",
  FinishChoicePreviewTransportError: "preview call drops and library refreshes to v2",
  ApplyPendingChange: "athlete clicks Apply to Plan",
  FinishApplySuccess: "server applies the Plan Change",
  Done: "flow stays finished",
};

export const step = (action: string) => STEP[action] ?? action;
