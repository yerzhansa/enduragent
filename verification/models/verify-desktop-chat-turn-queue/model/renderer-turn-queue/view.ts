// View for /statechart: Desktop Chat renderer turn lifecycle, split boot readiness, queue drain, and recovery locks.
type Vars = Record<string, unknown>;

export const title = "Desktop Chat renderer turn lifecycle, split boot readiness, queue drain, and recovery locks";

export const state = (v: Vars) => {
  if (v.canDrain === true && v.canType === false) return "setupReady true while canType false";
  if (v.calledModelWithoutCanDrain === true) return "Called AI model without canDrain";
  if (v.queueBlockedWithoutAi === true) return "Queue load/remove blocked without AI";
  if (v.retryClickSilentlyDropped === true) return "Enabled Retry click silently dropped";
  if (v.concurrentActiveTasks === true) return "Overlapping turns (activeTask clobbered)";
  if (v.violatedRetryInterruptedGuard === true) return "retryInterrupted bypassed lock or claim";
  if (v.violatedDiscardRetryGuard === true) return "discardRetry bypassed modal/decision lock";
  if (v.ranRestoredSlashCommandAuto === true) return "Restored slash command auto-drained";
  if (v.rewoundQueueRevision === true) return "Stale snapshot rewound queueRevision";
  if (v.canType === false) return "LanguageGate open (canType = FALSE)";
  if (v.queueProbe === "idle") return "Boot idle (queue probe pending)";
  if (v.queueProbe === "loading") return "Loading chat queue";
  if (v.queueProbe === "failed") return "Queue probe failed (awaiting daemon ready)";
  if (v.status === "streaming") return "Coach streaming reply";
  if (v.activeTaskInFlight === true) {
    return v.status === "interrupted"
      ? "Interrupted (finally still awaiting context refresh)"
      : "Idle (finally still awaiting context refresh)";
  }
  if (v.status === "interrupted") {
    return v.retryPending === true ? "Interrupted (deferred Retry queued)" : "Turn interrupted";
  }
  if (v.retryRequired === true) {
    return v.decisionBlocked === true || v.planCreationBlocked === true
      ? "Recovery claim pending (locked by modal/decision)"
      : v.canDrain === false
        ? "Recovery claim pending (no AI; Discard enabled, Retry disabled)"
        : "Recovery claim pending";
  }
  if (v.queuedHeadKind === "restored_cmd") {
    return v.canDrain === false
      ? "Restored slash command waiting (no AI; Remove enabled, Run disabled)"
      : "Restored slash command waiting in queue";
  }
  if (v.queuedHeadKind === "ordinary") {
    return v.canDrain === false
      ? "Ordinary message queued (waiting for AI; Remove enabled)"
      : "Ordinary message queued";
  }
  if (v.canDrain === false) return "Chat ready to type (AI not connected)";
  return v.decisionBlocked === true
    ? "Chat idle (Decision active)"
    : v.planCreationBlocked === true
      ? "Chat idle (Plan Creation modal active)"
      : "Chat idle";
};

export const group = (v: Vars) => {
  if (v.canType === false || v.queueProbe !== "loaded") return "boot";
  if (v.status === "streaming") return "streaming";
  if (v.activeTaskInFlight === true) return "finally";
  if (v.status === "interrupted" || v.retryRequired === true) return "recovery";
  return "idle";
};

export const colors = {
  boot: "gray",
  idle: "teal",
  streaming: "blue",
  finally: "yellow",
  recovery: "orange",
};

const STEP: Record<string, string> = {
  LanguageGateCompletes: "language gate completes (canType = TRUE)",
  StartChatProbes: "boot.ts calls chatController.start()",
  QueueProbeSucceeds: "queue probe loads queue snapshot",
  QueueProbeFails: "queue probe fails while daemon is unavailable",
  OnboardingBecomesReady: "setupReady becomes TRUE (canDrain = TRUE)",
  OnboardingLosesProvider: "AI provider removed or needs repair (canDrain = FALSE)",
  DaemonLifecycleReady: 'daemon emits enduragent-lifecycle "ready"',
  EnqueueOrdinaryMessage: "athlete sends a message to the queue",
  RestoreSlashCommandInQueue: "restored slash command appears at queue head",
  RemoveQueuedMessage: "athlete clicks Remove on queued message",
  ToggleDecisionBlocked: "Coach Decision lock toggles",
  TogglePlanCreationBlocked: "Plan Creation modal lock toggles",
  ToggleQueueMutation: "background queue mutation starts/ends",
  AutoDrainTick: "auto-drain starts next queued turn",
  TurnStreamFinishesEnterFinally: "turn finishes and awaits refreshTrainingContext()",
  TurnStreamInterruptedEnterFinally: "turn interrupts and awaits refreshTrainingContext()",
  TurnFinallyFinishes: "finally finishes and clears activeTask",
  ReceiveRecoveryClaimSnapshot: "daemon delivers retryRequired recovery claim",
  ReceiveStaleQueueSnapshot: "stale revision-0 queue snapshot arrives",
  ManualStartTurnWhileIdle: "athlete triggers queued command / retry / decision",
  RetryInterruptedImmediate: "athlete clicks Retry on interrupted turn",
  ScheduleDeferredRetryInterrupted: "athlete clicks Retry while finally is running",
  DeferredRetryInterruptedFires: "deferred retryInterrupted runs after finally",
  DiscardRetry: "athlete clicks Discard on recovery claim",
  ClickRetryMessageButton: "athlete clicks enabled Retry message button while canDrain = FALSE",
};

export const step = (action: string) => STEP[action] ?? action;
