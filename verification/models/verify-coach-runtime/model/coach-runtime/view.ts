// View for /statechart: Scheduler, session-lock drain, and memory flush.
type Vars = Record<string, unknown>;

const PROC: Record<string, string> = {
  boot: "Starting the coach",
  running: "Coach running",
  closing: "Shutting down",
  exited: "Exited cleanly",
  crashed: "Crashed",
  rebooted: "Started again",
};

const SCHED: Record<string, string> = {
  idle: "Not started",
  "armed-ok": "Waiting intervalMs",
  "armed-after-fail": "Failed boot; waiting intervalMs",
  "armed-zero": "Failed boot; armed at 0 ms (immediate retry)",
  ticking: "Scheduled sync in flight (timerHandle = null)",
  "reentered-ok": "In-flight tick; re-entrant start() blocked",
  "dup-loops": "Duplicate concurrent timer loops",
  done: "Scheduled tick finished",
  stopped: "Stopped",
};

const MEM: Record<string, string> = {
  clean: "No unflushed backlog",
  "ram-only": "Unflushed messages in RAM (pendingFlushMessages)",
  "ram-and-disk": "Both RAM buffer and disk .flush-pending archive",
  "disk-only": "Disk .flush-pending archive preserved",
  flushed: "All pending archives flushed",
  "dropped-disk": "Disk archive discarded without flushing",
};

export const title = "Coach runtime: Scheduler, session locks, and memory flush";

export const state = (v: Vars) => ({
  Process: PROC[String(v.proc)] ?? String(v.proc),
  Scheduler: SCHED[String(v.schedPhase)] ?? String(v.schedPhase),
  "Session lock": `turn=${String(v.turnLock)}, flush=${String(v.flushLock)}, drain=${String(v.drainState)}`,
  "Memory flush":
    v.overAdvanced === "over-advanced"
      ? `${MEM[String(v.memState)] ?? String(v.memState)}; lastFlushMessageCount > history.length`
      : (MEM[String(v.memState)] ?? String(v.memState)),
});

const STEP: Record<string, string> = {
  BootSyncOk: "The coach starts, the initial sync succeeds, and Scheduler arms",
  BootSyncFailed: "The coach starts, the initial sync fails, and Scheduler starts",
  SchedulerTickFires: "Scheduler timer fires (clears timerHandle = null and starts runSync)",
  SchedulerReentrantStart: "scheduler.start() is called again while a scheduled tick is in flight",
  SchedulerTickFinishes: "In-flight scheduled sync finishes",
  TurnStarts: "Athlete sends a message (engine.chat takes the session lock)",
  TurnQueuesFlush: "In-flight chat() turn calls queueFlush, chaining P2 behind P1 on session lock",
  TurnFinishes: "In-flight chat() turn finishes and releases P1",
  QueuedFlushFinishes: "Chained background queueFlush (P2) finishes",
  TrimFlushFailsDeferRam: "Pre-compaction trim flush fails; deferUnflushed buffers messages in RAM",
  StaleResetArchivesDisk: "Stale session reset archives remaining messages to a .flush-pending disk file",
  RecoveryFlushRuns: "Next turn runs recovery flush over RAM buffer and disk archive",
  PreCompactionTurnFails: "In-turn pre-compaction flush runs with [userTurnMessage], then the turn fails before appendTurn",
  ExplicitResetCrashesMidIntent: "Explicit resetSession fails pre-reset flush, writes reset intent, and crashes before finishReset",
  CloseStarts: "The coach shuts down (engine.settle -> drainSessionLocks)",
  ProcessExits: "The drain settles and the process exits",
  Reboot: "The next start recovers any pending reset intent",
};

export const step = (action: string) => STEP[action] ?? action;
