// View for /statechart: Telegram operator capture polling handoff and setup.ts
// secret commit/cleanup lifecycle.
type Vars = Record<string, unknown>;

const CAPTURE_STAGE: Record<string, string> = {
  inactive: "Capture not running",
  getme_ok: "getMe() succeeded",
  polling: "Capture bot polling for pairing code",
  awaiting_stop: "Waiting for capture bot.stop() / bot.start()",
  confirming: "Operator confirming captured ID",
  returned: "captureAndPersistOperator returned",
};

const CAPTURE_BOT: Record<string, string> = {
  stopped: "Capture bot stopped",
  dropping_pending: "Dropping pending updates (drop_pending_updates: true)",
  running: "Capture bot actively polling getUpdates",
  stopping: "Capture bot stopping (getUpdates may still be open)",
};

const SECRET_STATE: Record<string, string> = {
  none: "No backend secrets created",
  uncommitted: "New backend secret created (config.yaml not yet written)",
  committed: "Live secret referenced by committed config.yaml",
  cleaned: "Uncommitted backend secret cleaned up",
  deleted_live: "LIVE committed secret deleted or targeted for deletion",
};

export const title = "Telegram operator capture handoff and setup.ts secret lifecycle";

export const state = (v: Vars) => ({
  "Entry point": String(v.entryPoint),
  "Capture stage": CAPTURE_STAGE[String(v.captureStage)] ?? String(v.captureStage),
  "Capture bot": CAPTURE_BOT[String(v.captureBot)] ?? String(v.captureBot),
  "Pairing code": v.codePrinted === true ? "Printed" : "Not printed yet",
  "Main bot": v.mainBotPolling === true ? "Polling getUpdates" : "Not started",
  "Setup stage": String(v.setupStage),
  "Secret state": SECRET_STATE[String(v.secretState)] ?? String(v.secretState),
  "Tracked in ctx.createdThisRun": v.trackedInCtx === true ? "Yes" : "No",
});

const STEP: Record<string, string> = {
  CaptureStartPolling: "captureAndPersistOperator starts bot.start({ drop_pending_updates: true })",
  UserSendsCodeBeforeDropDone: "operator sends pairing code immediately while drop_pending_updates is running",
  CaptureDropPendingCompletes: "drop_pending_updates completes and polling starts",
  CaptureReceivesCode: "capture middleware receives the pairing code and calls bot.stop()",
  CaptureTimeoutFires: "capture timeout or Ctrl+C skip calls bot.stop()",
  CaptureStopSettlesOk: "capture bot polling stops cleanly",
  CaptureStopOrStartRejects: "capture bot.stop() or detached bot.start() rejects",
  CaptureConfirmOutcome: "operator confirm prompt finishes and capture returns",
  MainBotStartsPolling: "runBinary starts the main Telegram bot polling loop",
  SetupCollectSecrets: "setup creates new 1Password/Keychain secret and records it in ctx.createdThisRun",
  SetupAbortBeforeCommit: "setup aborts before writing config.yaml and cleans up the uncommitted secret",
  SetupDeclineOverwrite: "operator declines overwriting existing config.yaml",
  SetupCommitConfig: "setup commits config.yaml and enters runOperatorCaptureStep",
  SetupCaptureStepCompletes: "runOperatorCaptureStep finishes normally",
  SetupCaptureStepErrorOrCancel: "runOperatorCaptureStep errors or cancels and triggers cleanup",
};

export const step = (action: string) => STEP[action] ?? action;
