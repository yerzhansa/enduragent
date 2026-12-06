// View for /statechart: npm CLI boot, crash breadcrumbs, REPL, Scheduler, session-lock drain, and memory flush.
type Vars = Record<string, unknown>;

const PROC: Record<string, string> = {
  boot: "Booting CLI",
  repl: "CLI REPL running",
  closing: "Shutting down CLI",
  exited: "Exited cleanly (code 0)",
  crashing: "Inside crash handler (onDeath)",
  crashed: "Crashed (code 1)",
  rebooted: "Rebooted next CLI run",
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

export const title = "npm CLI runtime: breadcrumbs, REPL, Scheduler, session locks, and memory flush";

export const state = (v: Vars) => ({
  Process: PROC[String(v.proc)] ?? String(v.proc),
  Breadcrumb:
    v.falseUncleanWarn === true
      ? "FALSE previous_run_unclean warning after clean exit"
      : String(v.breadcrumb),
  "Crash handler":
    v.deathEntries === 2
      ? "Re-entered onDeath twice!"
      : v.reentryAttempted === true
        ? "Re-entry blocked by crashing latch"
        : `Entries: ${String(v.deathEntries)}`,
  REPL:
    Number(v.replActive) > 1
      ? `${String(v.replActive)} lines running concurrently`
      : `${String(v.replActive)} active (${String(v.replLinesStarted)} started)`,
  Scheduler: SCHED[String(v.schedPhase)] ?? String(v.schedPhase),
  "Session lock": `turn=${String(v.turnLock)}, flush=${String(v.flushLock)}, drain=${String(v.drainState)}`,
  "Memory flush":
    v.overAdvanced === "over-advanced"
      ? `${MEM[String(v.memState)] ?? String(v.memState)}; lastFlushMessageCount > history.length`
      : (MEM[String(v.memState)] ?? String(v.memState)),
});

const STEP: Record<string, string> = {
  BootCliSyncOk: "CLI boots, writes running breadcrumb, initial sync succeeds, and Scheduler arms",
  BootCliSyncFailed: "CLI boots, writes running breadcrumb, initial sync fails, and Scheduler starts",
  SchedulerTickFires: "Scheduler timer fires (clears timerHandle = null and starts runSync)",
  SchedulerReentrantStart: "scheduler.start() is called again while a scheduled tick is in flight",
  SchedulerTickFinishes: "In-flight scheduled sync finishes",
  ReplLineStarts: "Athlete enters a line in CLI REPL (rl.on('line') starts handling)",
  TurnQueuesFlush: "In-flight chat() turn calls queueFlush, chaining P2 behind P1 on session lock",
  TurnFinishes: "In-flight chat() turn finishes and releases P1",
  QueuedFlushFinishes: "Chained background queueFlush (P2) finishes",
  TrimFlushFailsDeferRam: "Pre-compaction trim flush fails; deferUnflushed buffers messages in RAM",
  StaleResetArchivesDisk: "Stale session reset archives remaining messages to a .flush-pending disk file",
  RecoveryFlushRuns: "Next turn runs recovery flush over RAM buffer and disk archive",
  PreCompactionTurnFails: "In-turn pre-compaction flush runs with [userTurnMessage], then the turn fails before appendTurn",
  ExplicitResetCrashesMidIntent: "Explicit resetSession fails pre-reset flush, writes reset intent, and crashes before finishReset",
  CliCloseStarts: "Athlete exits CLI (/quit or EOF -> rl.on('close') -> closeRuntime -> drainSessionLocks)",
  CliProcessExits: "closeRuntime drain settles and CLI calls process.exit(0)",
  UncaughtExceptionFires: "Uncaught exception triggers process-guard.ts onDeath",
  CrashHandlerReenters: "Nested error fires inside onDeath while crashing latch is active",
  CrashHandlerExits: "Crash handler finishes and exits with code 1",
  RebootCli: "Next CLI launch runs logBootLine and recovers any pending reset intent",
};

export const step = (action: string) => STEP[action] ?? action;
