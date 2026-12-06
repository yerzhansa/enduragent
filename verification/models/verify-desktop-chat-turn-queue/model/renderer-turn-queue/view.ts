// View for /statechart: Desktop Chat renderer turn lifecycle, queue drain, and recovery locks.
type Vars = Record<string, unknown>;

export const title = "Desktop Chat renderer turn lifecycle, queue drain, and recovery locks";

export const state = (v: Vars) => {
  if (v.concurrentActiveTasks === true) return "Overlapping turns (activeTask clobbered)";
  if (v.violatedRetryInterruptedGuard === true) return "retryInterrupted bypassed lock or claim";
  if (v.violatedDiscardRetryGuard === true) return "discardRetry bypassed modal/decision lock";
  if (v.ranRestoredSlashCommandAuto === true) return "Restored slash command auto-drained";
  if (v.rewoundQueueRevision === true) return "Stale snapshot rewound queueRevision";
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
      : "Recovery claim pending";
  }
  if (v.queuedHeadKind === "restored_cmd") return "Restored slash command waiting in queue";
  if (v.queuedHeadKind === "ordinary") return "Ordinary message queued";
  return v.decisionBlocked === true
    ? "Chat idle (Decision active)"
    : v.planCreationBlocked === true
      ? "Chat idle (Plan Creation modal active)"
      : "Chat idle";
};

export const group = (v: Vars) => {
  if (v.status === "streaming") return "streaming";
  if (v.activeTaskInFlight === true) return "finally";
  if (v.status === "interrupted" || v.retryRequired === true) return "recovery";
  return "idle";
};

export const colors = {
  idle: "teal",
  streaming: "blue",
  finally: "yellow",
  recovery: "orange",
};

const STEP: Record<string, string> = {
  EnqueueOrdinaryMessage: "athlete sends a message to the queue",
  RestoreSlashCommandInQueue: "restored slash command appears at queue head",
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
};

export const step = (action: string) => STEP[action] ?? action;
