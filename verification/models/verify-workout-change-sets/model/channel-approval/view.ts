// View for /statechart: Telegram & Terminal approval handshake, /start reset, and blocked notices.
type Vars = Record<string, unknown>;

const WCS_LABEL: Record<string, string> = {
  none: "No pending workout proposal",
  "review-ready": "Proposal ready to deliver",
  "awaiting-approval": "Waiting for athlete approval",
  blocked: "Blocked by preflight check",
  abandoned: "Abandoned (undelivered notice)",
  completed: "Applied to calendar",
  canceled: "Canceled",
};

export const title =
  "Telegram & Terminal approval handshake, /start session reset, and Terminal control";

export const state = (v: Vars) => ({
  Channel: v.channel === "telegram" ? "Telegram" : "Terminal CLI",
  Conversation: v.convEpoch === 1 ? "Original conversation (#1)" : "New conversation after /start (#2)",
  "Workout proposal": `${WCS_LABEL[String(v.wcsState)] ?? String(v.wcsState)}${
    v.wcsEpoch === 0 ? "" : ` (from conv #${String(v.wcsEpoch)})`
  }`,
  "ConfirmationGate":
    v.cgPending === true ? `Pending tool confirmation (from conv #${String(v.cgEpoch)})` : "Empty",
  "Terminal control":
    v.channel === "terminal"
      ? v.termControl === "armed"
        ? "Armed (intercepts readline input)"
        : "Cleared"
      : "N/A",
  Violation: v.fault === "none" ? "None" : String(v.fault),
});

const STEP: Record<string, string> = {
  CoachProposesWorkouts: "coach prepares a workout proposal for the athlete",
  DeliverPendingReview: "channel delivers review and arms inline buttons or Terminal control",
  ApproveHitsPreflightBlock: "athlete approves, preflight blocks the change, and blocked notice is sent",
  UnrelatedChatTurn: "athlete sends an unrelated chat message and the channel runs post-reply hooks",
  AthleteDismissesBlocked: "athlete tries to cancel or dismiss the blocked workout proposal",
  CoachProposesGatedTool: "coach proposes a ConfirmationGate-gated tool (e.g. plan_save)",
  StartNewConversation: "athlete runs /start (engine.resetSession) to begin a new conversation",
  ClickOldWorkoutButtonAfterReset: "athlete taps an old conversation's workout Approve button after /start",
  ClickOldConfirmButtonAfterReset: "athlete taps an old conversation's ConfirmationGate Confirm button after /start",
  RevisionFailsInTerminal: "a revision turn fails in CLI mode, abandoning the pending proposal",
  DeliverAbandonedInTerminal: "terminalWorkoutApproval.present() prints the abandoned notice",
  TerminalConversationalYesNo: "athlete types bare 'yes' or 'no' in CLI chat while approval is armed",
  TerminalInputHitsStaleControl: "athlete types in CLI and stale Terminal control swallows the input",
  ResolveNormally: "athlete explicitly approves or cancels in the current conversation",
  ResolveGatedNormally: "athlete confirms or cancels the current ConfirmationGate prompt",
  Done: "channel stays idle with no pending approvals",
};

export const step = (action: string) => STEP[action] ?? action;
