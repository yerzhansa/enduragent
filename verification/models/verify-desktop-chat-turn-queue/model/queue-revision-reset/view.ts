// View for /statechart: the daemon queue revision across Delete everything and the renderer's stale filter.
type Vars = Record<string, unknown>;

export const title = "Chat queue revision after Delete everything";

export const state = (v: Vars) => {
  if (v.messageHidden === true) return "Message queued in the daemon but dropped by the renderer";
  if (v.daemonQueued === true) return "Message queued and shown";
  if (v.erased === true) {
    return Number(v.daemonRevision) < Number(v.rendererRevision)
      ? "History erased; daemon revision behind the renderer"
      : "History erased; revisions in step";
  }
  return "Idle";
};

export const group = (v: Vars) => {
  if (v.messageHidden === true) return "lost";
  if (v.daemonQueued === true) return "queued";
  if (v.erased === true) return "erased";
  return "idle";
};

export const colors = {
  idle: "teal",
  queued: "blue",
  erased: "purple",
  lost: "orange",
};

const STEP: Record<string, string> = {
  SendMessage: "athlete sends a message (enqueueChatMessage, revision + 1)",
  DrainQueuedMessage: "drain() runs the queued message (claim and complete, revision + 2)",
  EraseEverything: "Delete everything removes the queue file; historyErased() runs",
};

export const step = (action: string) => STEP[action] ?? action;
