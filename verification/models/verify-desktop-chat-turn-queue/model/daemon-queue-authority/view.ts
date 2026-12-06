// View for /statechart: Daemon ChatQueueStore authority, attachment acceptance, and reconciliation.
type Vars = Record<string, unknown>;

export const title = "Daemon ChatQueueStore authority, attachment acceptance, and claim reconciliation";

export const state = (v: Vars) => {
  if (v.corruptedLiveClaim === true) return "Live in-flight claim corrupted to retry-required";
  if (v.claimedUnacceptedItem === true) return "Claimed item before attachment acceptance settled";
  if (v.claimedDuringPendingDecision === true) return "Claimed queued turn during pending Decision";
  if (v.discardRacedLiveRun === true) return "discardQueuedTurn raced live runQueue";
  if (v.activeRunInFlight === true && v.claimStatus === "claimed") return "Daemon executing claimed turn";
  if (v.activeRunInFlight === true && v.claimStatus === "retry_required") {
    return "Daemon entering authority to retry claim";
  }
  if (v.claimStatus === "claimed") return "Orphaned claim on disk (post-crash)";
  if (v.claimStatus === "retry_required") return "Recovery claim awaiting Retry or Discard";
  if (v.queueItem === "unaccepted") return "Item written to queue (acceptQueuedMessage pending)";
  if (v.queueItem === "accepted") {
    return v.pendingDecision === true
      ? "Queued with accepted attachments (blocked by Decision)"
      : "Queued with accepted attachments";
  }
  return v.pendingDecision === true ? "Queue empty (Decision pending)" : "Queue empty";
};

export const group = (v: Vars) => {
  if (v.activeRunInFlight === true) return "running";
  if (v.claimStatus === "retry_required" || v.claimStatus === "claimed") return "recovery";
  if (v.queueItem !== "none") return "queued";
  return "idle";
};

export const colors = {
  idle: "teal",
  queued: "blue",
  running: "purple",
  recovery: "orange",
};

const STEP: Record<string, string> = {
  EnqueueWithAttachment: "enqueueChatMessage writes item with attachments",
  AcceptQueuedAttachmentSucceeds: "acceptQueuedMessage succeeds",
  AcceptQueuedAttachmentFails: "acceptQueuedMessage fails and attempts rollback",
  TogglePendingDecision: "pending Coach Decision toggles",
  RunQueueClaimHead: "runQueue claims queue head under withQueueAuthority",
  RunQueueEnterRetryAuthority: "runQueue enters authority to retry recovery claim",
  RunQueuePromoteRetryToClaimed: "runQueue flips recovery claim back to claimed",
  RunQueueCompletes: "runQueue completes and deletes claim",
  DaemonCrashMidRun: "daemon crashes mid-turn leaving orphaned claim",
  GetChatQueueReconcile: "getChatQueue runs ChatQueueStore.reconcile()",
  EraseReadsChatQueue: "history erase reads the queue through store.getChatQueue() -> reconcile()",
  RunQueueTurnTakesSessionLock: "agent.chat() takes the session lock for the claimed turn",
  DiscardQueuedTurn: "discardQueuedTurn deletes recovery claim",
};

export const step = (action: string) => STEP[action] ?? action;
