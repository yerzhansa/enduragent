// View for /statechart: Plan Creation command queue and Limits editor concurrency.
type Vars = Record<string, unknown>;

export const title = "Plan Creation command queue and Limits editor concurrency";

export const state = (v: Vars) => {
  if (v.readFiredWithoutAi === true) return "read_limits fired without AI readiness";
  if (v.staleReadApplied === true) return "Stale readLimits corrupted fresh Limits editor";
  if (v.cmdSucceededAfterReject === true) return "Queued command ran after rejection (stale error leaked)";
  if (v.unsafeEditOrDiscard === true) return "Switched step while read/write was in flight";
  if (v.stalePreviewApplied === true) return "Stale preview overwrote Limits summary";
  if (v.draining === true) {
    return v.cmdError === true
      ? "Draining 2nd command after 1st was rejected"
      : "Draining queued Plan Creation commands";
  }
  if (v.step === "goal") return "Editing Goal step";
  if (v.reading === true) return "Reading typed training limits";
  return v.editorGen === 2 ? "Re-opened Limits editor (gen 2)" : "Limits step ready";
};

export const group = (v: Vars) => {
  if (v.draining === true || v.reading === true) return "busy";
  if (v.step === "goal") return "edit";
  return "limits";
};

export const colors = {
  limits: "teal",
  busy: "yellow",
  edit: "blue",
};

const STEP: Record<string, string> = {
  OnboardingBecomesReady: "AI provider setup completes (canDrain becomes true)",
  OnboardingLosesProvider: "AI provider disconnects or requires repair (canDrain becomes false)",
  StartReadLimits: "athlete submits typed limit text to read_limits",
  TryReadLimitsWithoutAi: "athlete attempts read_limits while AI setup is not ready (~canDrain)",
  SwitchToGoalStep: "athlete clicks Change Goal while read/write runs",
  ReturnToLimitsStep: "athlete returns to Limits step (fresh editor)",
  ReadLimitsResolves: "read_limits RPC resolves",
  PreviewLimitsResolves: "preview_limits RPC resolves",
  EnqueueTwoCommands: "athlete queues two Plan Creation updates",
  DrainFirstCommandRejected: "server rejects first queued command",
  DrainSecondCommandSucceeds: "second queued command runs and succeeds",
  Done: "editor and queue stay idle",
};

export const step = (action: string) => STEP[action] ?? action;
