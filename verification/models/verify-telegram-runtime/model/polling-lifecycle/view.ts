// View for /statechart: Telegram polling lifecycle, work ledger generations, /update, and shutdown.
type Vars = Record<string, unknown>;

const POLLING: Record<string, string> = {
  idle: "Not started",
  running: "Long-polling active",
  stopping: "Stopping polling (bot.stop in flight)",
  stopped: "Polling stopped",
  zombie: "Zombie (polling dead after failed /update, silent)",
  exited: "Process exited",
};

const UPDATE: Record<string, string> = {
  none: "None",
  installing: "Installing npm self-update",
};

const SHUTDOWN: Record<string, string> = {
  none: "None",
  stopping: "Stopping bot for shutdown",
  done: "Shutdown finished",
};

export const title = "Telegram polling lifecycle, ledger generations, /update, and shutdown";

export const state = (v: Vars) => ({
  Polling: POLLING[String(v.polling)] ?? String(v.polling),
  Generation: `gen ${String(v.gen)} (${v.sealed ? "sealed" : "open"}, ${v.stopped ? "stopped" : "active"}, ${v.currentInLedger ? "in ledger" : "ORPHANED"})`,
  "Batch / inline": `${v.batchPending ? "Batch update pending" : "No batch pending"}; ${v.inlineCmd === "running" ? "inline /start or /sync running" : "no inline command"}`,
  "/update": UPDATE[String(v.updatePhase)] ?? String(v.updatePhase),
  Shutdown: SHUTDOWN[String(v.shutdownPhase)] ?? String(v.shutdownPhase),
  "Last event": String(v.lastEvent),
});

const STEP: Record<string, string> = {
  StartPolling: "Telegram bot starts long-polling in generation 1",
  PollGetUpdatesOk: "getUpdates returns a multi-update batch with a remaining update in memory",
  PollGetUpdatesError: "getUpdates returns a Telegram API error envelope ({ ok: false })",
  StartInlineCommand: "athlete sends /start or /sync",
  FinishInlineCommand: "inline /start or /sync finishes",
  BeginStopPolling: "stopPolling() seals the generation and starts bot.stop()",
  ConcurrentStopPolling: "a second concurrent stopPolling() runs while the first bot.stop() is in flight",
  FirstStopResolves: "the first bot.stop() offset-ack request finishes",
  ProcessRemainingBatchUpdate: "grammY handleUpdates processes the remaining in-memory batch update",
  CaptureDrainRelease: "captureDrain().wait() finishes and calls snapshot.release()",
  RestartPolling: "startGeneration() opens generation 2 and restarts polling",
  AttemptDirectSend: "sendMessage() calls ledger.trackDirectSend()",
  TriggerUpdateNonPrimary: "a non-primary allowlisted sender runs /update",
  TriggerUpdatePrimary: "the primary operator runs /update (stops polling, drains, starts install)",
  UpdateInstallSucceeds: "npm self-update succeeds and exits the process",
  UpdateInstallFails: "npm self-update fails after polling already stopped",
  SignalShutdown: "SIGTERM/SIGINT starts makeBotShutdown and calls deps.stop()",
  ShutdownStopSucceeds: "deps.stop() resolves and makeBotShutdown drains and exits",
  ShutdownStopFails: "deps.stop() throws and makeBotShutdown exits",
};

export const step = (action: string) => STEP[action] ?? action;
