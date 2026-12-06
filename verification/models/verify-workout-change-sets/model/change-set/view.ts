// View for /statechart: WorkoutChangeSets persistent store lifecycle, recovery, and close queue.
type Vars = Record<string, unknown>;

const STATE_LABEL: Record<string, string> = {
  none: "No pending workout proposal",
  staged: "New proposal staged (turn still running)",
  incomplete: "Turn marked incomplete (duplicate proposal)",
  "review-ready": "Proposal ready to show athlete",
  "retry-ready": "Remaining workouts ready to retry",
  "awaiting-approval": "Waiting for athlete approval",
  preflighting: "Checking intervals.icu before writing",
  executing: "Writing workout to intervals.icu",
  uncertain: "Uncertain calendar write outcome",
  blocked: "Proposal blocked by preflight check",
  abandoned: "Proposal abandoned (turn did not finish)",
  completed: "All workouts written",
  canceled: "Proposal canceled",
};

const CLOSE_LABEL: Record<string, string> = {
  open: "Open",
  closing: "Closing (waiting on queue)",
  closed: "Closed (lock released)",
};

export const title = "Persistent workout change-set lifecycle, crash recovery, and close drain";

export const state = (v: Vars) => ({
  "Change-set": `${STATE_LABEL[String(v.recState)] ?? String(v.recState)} (pending ${String(v.pending)}, finished ${String(v.finished)})`,
  Approval:
    v.mode === "none"
      ? `Idle (tokens issued: ${String(v.tokenIssued)})`
      : `Mode: ${String(v.mode)} (token #${String(v.tokenIssued)})`,
  Account: v.accountMatch === true ? "Matches bound intervals.icu account" : "Changed externally",
  Uncertain:
    v.uncertainKind === "none"
      ? "None"
      : `${String(v.uncertainKind)}${v.recoveryChecked === true ? " (checked, still unresolved)" : ""}`,
  Service: `${CLOSE_LABEL[String(v.closeState)] ?? String(v.closeState)}${v.queuedOp === "none" ? "" : ` / queued op ${String(v.queuedOp)}`}`,
  Violation: v.fault === "none" ? "None" : String(v.fault),
});

const STEP: Record<string, string> = {
  OpenPersistedAbandonedPartial: "service restarts with an abandoned partial record on disk",
  PrepareComplete: "coach prepares a new complete 2-workout proposal",
  PrepareReviseOrReplace: "coach stages a revision over the active proposal",
  PrepareDuplicateInTurn: "coach submits a second proposal in the same turn (marked incomplete)",
  SettleTurnCommit: "turn finishes cleanly and commits staged proposal to review-ready",
  SettleTurnAbandon: "turn fails and settles as abandoned",
  CrashRecoverStaged: "process crashes mid-turn and startup recovery runs on staged record",
  AcknowledgeDelivery: "review is delivered and a fresh single-use approval token is armed",
  AccountChangesExternally: "connected intervals.icu account identity changes externally",
  ResolveCancel: "athlete cancels the pending proposal",
  ResolveApproveOrRetry: "athlete approves or retries the pending workouts",
  ResolveWithInvalidToken: "a stale or mismatched approval token attempts to resolve",
  ReplayTokenDuringPreflight: "the same approval token is replayed while resolve is in flight",
  PreflightAccountBlocked: "preflight detects account mismatch and blocks with zero writes",
  PreflightDrift: "preflight detects external calendar drift before writing",
  PreflightStartsNextWrite: "preflight passes and execution starts writing the next workout",
  ExecuteWriteConfirmed: "intervals.icu confirms the workout write and saves preflighting checkpoint",
  ExecuteAllWritesCompleted: "all workouts are written and the change-set saves completed",
  ExecuteWriteRejected: "intervals.icu rejects the write and moves remaining work to retry-ready",
  ExecuteWriteUncertain: "intervals.icu write ends with an uncertain timeout or error",
  CrashRecoverPreflighting: "process crashes in preflighting and startup recovery runs",
  RecoverUncertain: "startup recovery probes intervals.icu to reconcile the uncertain write",
  TryEscapeUncertain: "athlete tries to dismiss or cancel the unresolved uncertain state",
  BeginClose: "service.close() is called while resolve/execute is in flight",
  QueueOpWhileClosing: "another operation queues on serial() while close() is awaiting queue",
  RunQueuedOp: "the queued operation begins executing once the prior op settles",
  CompleteQueuedOp: "the queued operation finishes its store work",
  FinishClose: "service.close() finishes awaiting queue and releases the store lock",
  Done: "lifecycle stays in its finished state",
};

export const step = (action: string) => STEP[action] ?? action;
