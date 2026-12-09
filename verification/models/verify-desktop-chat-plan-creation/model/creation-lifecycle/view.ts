// View for /statechart: Plan Creation lifecycle (start, discard, activate, /plan).
type Vars = Record<string, unknown>;

export const title = "Desktop Chat Plan Creation lifecycle (start, discard, activate, /plan)";

export const state = (v: Vars) => {
  if (v.startBlockedWithoutAi === true) return "Plan Creation start blocked before AI setup";
  if (v.zombieResurrected === true) return "Zombie discarded Plan Creation resurrected";
  if (v.ghostActivateOpened === true) return "Ghost Activate dialog opened with no draft";
  if (v.slashPlanBypassedLock === true) return "/plan bypassed modal or Answer Check lock";
  if (v.emptyDraftActivated === true) return "Empty draft activated";
  if (v.driftedDraftActivated === true) return "Drifted draft activated without review";
  if (v.openActivateInFlight === true) {
    return v.uiModel === "none"
      ? "Opening Activate (creation vanished mid-flight)"
      : "Checking active Plan before opening Activate";
  }
  if (v.confirmation === "activate") {
    return v.serverFingerprint !== v.uiFingerprint
      ? "Activate dialog open (draft drifted on server)"
      : "Activate dialog open";
  }
  if (v.uiModel === "draft") {
    return v.uiDraft === "empty" ? "Draft ready (no workouts fit)" : "Live Draft ready";
  }
  if (v.uiModel === "in-progress") return "Plan Creation steps (Goal / Week / Limits)";
  if (v.serverStatus === "activated") return "Plan activated";
  if (v.serverStatus === "discarded") {
    return v.startCmdCached === true
      ? "Plan Creation discarded (stale startCommandId cached)"
      : "Plan Creation discarded";
  }
  if (v.serverStatus === "in-progress") return "Creation started on server (transport dropped)";
  return v.changeCheckPending === true ? "Chat idle (Answer Check docked)" : "Chat idle";
};

export const group = (v: Vars) => {
  if (v.uiModel === "in-progress") return "steps";
  if (v.uiModel === "draft" || v.confirmation === "activate") return "draft";
  if (v.serverStatus === "activated" || v.serverStatus === "discarded") return "done";
  return "idle";
};

export const colors = {
  idle: "teal",
  steps: "blue",
  draft: "purple",
  done: "tan",
};

const STEP: Record<string, string> = {
  OnboardingBecomesReady: "AI provider setup completes (canDrain becomes true)",
  OnboardingLosesProvider: "AI provider disconnects or requires repair (canDrain becomes false)",
  StartPlanCreationClean: "athlete starts Plan Creation",
  StartPlanCreationTransportDrop: "start succeeds on server but WebSocket drops",
  ReceiveServerCreation: "background refresh loads unfinished creation",
  CompleteInputsToEmptyDraft: "athlete enters limits where no workouts fit",
  CompleteInputsToValidDraft: "athlete finishes 3 inputs and sees live draft",
  TryActivateEmptyDraft: "athlete tries to activate empty draft",
  BeginOpenActivate: "athlete clicks Activate (reading plan.list)",
  BackgroundSyncReceivesNull: "background refresh clears creation while plan.list is in flight",
  FinishOpenActivate: "plan.list returns and opens Activate dialog",
  ServerDraftDriftsBeforeConfirm: "draft fingerprint changes before confirm",
  ConfirmActivate: "athlete confirms activation",
  OpenAndConfirmDiscard: "athlete discards Plan Creation",
  StartPlanCreationAgainAfterDiscard: "athlete starts Plan Creation again",
  OpenPlanChangeCheck: "Plan Change Answer Check docks in Chat",
  SubmitSlashPlan: "athlete submits /plan while locked",
  Done: "lifecycle stays finished",
};

export const step = (action: string) => STEP[action] ?? action;
