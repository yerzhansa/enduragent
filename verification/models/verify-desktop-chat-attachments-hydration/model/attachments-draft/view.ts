// View for /statechart: Desktop Chat attachments busy lock, debounced draft clear, and reconnect retry.
type Vars = Record<string, unknown>;

export const title = "Desktop Chat attachment write ownership, busy UI, and debounced draft persistence";

export const state = (v: Vars) => {
  if (v.mutatedDuringSubmit === true) return "Attachment mutation overlapped enqueueChatMessage";
  if (v.silentlyDroppedAttachmentClick === true) return "Enabled AttachmentPanel click silently dropped";
  if (v.wipedNewerTypedDraft === true) return "Completing submit wiped newly typed draft";
  if (v.staleRefreshOverwroteWrite === true) return "Stale refresh overwrote newer write";
  if (v.reconnectClobberedActiveSubmit === true) return "Reconnect draft retry clobbered active submit";
  if (v.submitInFlight === "enqueue") {
    return v.attachmentBusy === true
      ? "Submitting message (attachments locked busy)"
      : "Submitting message (attachmentBusy still FALSE)";
  }
  if (v.submitInFlight === "slash_or_change") {
    return v.unflushedNewTyping === true
      ? "Slash/Plan-Change submit in flight (new text typed <300ms)"
      : "Slash/Plan-Change submit in flight";
  }
  if (v.attachmentMutationInFlight === true) return "Attachment mutation in flight (buttons still enabled)";
  if (v.refreshInFlight === true) {
    return v.refreshIsStale === true ? "Stale attachment refresh in flight" : "Refreshing attachments";
  }
  if (v.failedDraftSavePending === true) return "Idle (failed draft save waiting for reconnect)";
  return "Idle";
};

export const group = (v: Vars) => {
  if (v.submitInFlight !== "none") return "submit";
  if (v.attachmentMutationInFlight === true) return "mutate";
  if (v.refreshInFlight === true) return "refresh";
  return "idle";
};

export const colors = {
  idle: "teal",
  submit: "blue",
  mutate: "purple",
  refresh: "yellow",
};

const STEP: Record<string, string> = {
  StartEnqueueSubmit: "athlete submits message (enqueueChatMessage)",
  FinishEnqueueSubmit: "enqueueChatMessage settles",
  StartSlashOrPlanChangeSubmit: "athlete submits /plan, /feedback, or Plan Change",
  TypeNewDraftWithinDebounceWindow: "athlete types new draft text within 300ms debounce",
  FinishSlashOrPlanChangeSubmit: "slash/Plan-Change submit finishes and clears draft",
  ClickAttachmentPanelAction: "athlete clicks Remove / Retry / Select Workout / Choose File",
  FinishAttachmentMutation: "attachment mutation RPC finishes",
  StartAttachmentRefresh: "getChatAttachmentComposer refresh starts",
  FinishAttachmentRefresh: "getChatAttachmentComposer refresh resolves",
  RecordFailedDraftSave: "draft save fails (queued for reconnect)",
  ReconnectTriggersDraftRetry: "WebSocket reconnect retries failed draft save",
};

export const step = (action: string) => STEP[action] ?? action;
