---- MODULE CliReplSchedulerMemory ----
EXTENDS Naturals

\* npm CLI Binary Lifecycle, Crash Breadcrumbs, Terminal REPL, Sync Scheduler,
\* Session Lock Drain, and Memory Flush / Reset Archive Durability.
\*
\* Code anchors (sync commit 161fde5cb):
\*   - packages/core/src/run-binary.ts:
\*       runBinaryWithLanguage (boot crash handlers + logBootLine, closeRuntime,
\*       CLI rl.on("close"), CLI rl.on("line"))
\*   - packages/core/src/process-guard.ts:
\*       installCrashHandlers (crashing re-entrancy latch), logBootLine,
\*       markCleanShutdown
\*   - packages/core/src/reference/runtime.ts: bootstrapReference
\*   - packages/core/src/reference/sync/scheduler.ts:
\*       Scheduler.start, Scheduler.stop, Scheduler.scheduleNext
\*   - packages/engine/src/agent/session-lock.ts:
\*       withSessionLock, drainSessionLocks
\*   - packages/engine/src/agent/coach-agent.ts:
\*       flushNewMessages, queueFlush, settle, chat (recovery flush + pre-compaction),
\*       resetSession
\*   - packages/core/src/agent/conversation-store.ts:
\*       resetConversation, finishReset, recoverIntent

CONSTANTS
  CliCloseMarksCleanShutdown,              \* run-binary.ts: CLI exit calls markCleanShutdown
  ReplSerializesLines,                     \* run-binary.ts: CLI rl.on("line") serializes turns
  SchedulerDelaysOnMissingState,           \* scheduler.ts: missing .scheduler.json waits intervalMs
  SchedulerStartGuardsRunning,             \* scheduler.ts: start() guards in-flight tick
  DrainLoopsUntilLocksSettle,              \* session-lock.ts: drainSessionLocks loops over chained locks
  RecoveryFlushMergesRamAndDisk,           \* coach-agent.ts: recovery flush keeps disk archive when ramPending > 0
  PreCompactionFlushBoundsCountToHistory,  \* coach-agent.ts: pre-compaction flush does not over-advance past history
  RecoverIntentPreservesFlushPending,      \* conversation-store.ts: recoverIntent preserves flushPending flag
  CrashHandlerChecksLatch                  \* process-guard.ts: onDeath guards re-entrancy with crashing latch

VARIABLES
  proc,              \* "boot" | "repl" | "closing" | "exited" | "crashing" | "crashed" | "rebooted"
  breadcrumb,        \* On-disk last-run.json: "none" | "running" | "unclean"
  lastExitClean,     \* TRUE if the prior process exited cleanly via /quit or rl.close()
  falseUncleanWarn,  \* TRUE if logBootLine logged previous_run_unclean after a clean exit
  deathEntries,      \* 0..2: number of times onDeath entered in the current process
  reentryAttempted,  \* TRUE if a second fatal error fired while onDeath was executing
  replActive,        \* 0..2: concurrently executing rl.on("line") handlers
  replLinesStarted,  \* 0..2: bounded count of REPL lines started in this run
  schedPhase,        \* "idle" | "armed-ok" | "armed-after-fail" | "armed-zero"
                     \* | "ticking" | "reentered-ok" | "dup-loops" | "done" | "stopped"
  bootSyncFailed,    \* TRUE if initial bootstrapReference sync failed
  turnLock,          \* "idle" | "in-turn" | "done" (P1 on session-lock)
  flushLock,         \* "none" | "chained" | "running" | "done" (P2 chained by queueFlush)
  drainState,        \* "idle" | "wait-p1" | "wait-p2" | "settled" (drainSessionLocks)
  flushEverChained,  \* TRUE if queueFlush chained P2 onto locks during an active turn
  memState,          \* "clean" | "ram-only" | "ram-and-disk" | "disk-only" | "flushed" | "dropped-disk"
  resetIntent,       \* On-disk reset intent: "none" | "explicit-pending"
  overAdvanced       \* "none" | "checked-ok" | "over-advanced" (pre-compaction lastFlushMessageCount)

vars == <<
  proc, breadcrumb, lastExitClean, falseUncleanWarn,
  deathEntries, reentryAttempted,
  replActive, replLinesStarted,
  schedPhase, bootSyncFailed,
  turnLock, flushLock, drainState, flushEverChained,
  memState, resetIntent, overAdvanced
>>

TypeOK ==
  /\ proc \in {"boot", "repl", "closing", "exited", "crashing", "crashed", "rebooted"}
  /\ breadcrumb \in {"none", "running", "unclean"}
  /\ lastExitClean \in BOOLEAN
  /\ falseUncleanWarn \in BOOLEAN
  /\ deathEntries \in {0, 1, 2}
  /\ reentryAttempted \in BOOLEAN
  /\ replActive \in {0, 1, 2}
  /\ replLinesStarted \in {0, 1, 2}
  /\ schedPhase \in {
       "idle", "armed-ok", "armed-after-fail", "armed-zero",
       "ticking", "reentered-ok", "dup-loops", "done", "stopped"
     }
  /\ bootSyncFailed \in BOOLEAN
  /\ turnLock \in {"idle", "in-turn", "done"}
  /\ flushLock \in {"none", "chained", "running", "done"}
  /\ drainState \in {"idle", "wait-p1", "wait-p2", "settled"}
  /\ flushEverChained \in BOOLEAN
  /\ memState \in {"clean", "ram-only", "ram-and-disk", "disk-only", "flushed", "dropped-disk"}
  /\ resetIntent \in {"none", "explicit-pending"}
  /\ overAdvanced \in {"none", "checked-ok", "over-advanced"}

Init ==
  /\ proc = "boot"
  /\ breadcrumb = "none"
  /\ lastExitClean = FALSE
  /\ falseUncleanWarn = FALSE
  /\ deathEntries = 0
  /\ reentryAttempted = FALSE
  /\ replActive = 0
  /\ replLinesStarted = 0
  /\ schedPhase = "idle"
  /\ bootSyncFailed = FALSE
  /\ turnLock = "idle"
  /\ flushLock = "none"
  /\ drainState = "idle"
  /\ flushEverChained = FALSE
  /\ memState = "clean"
  /\ resetIntent = "none"
  /\ overAdvanced = "none"

\* ---------------------------------------------------------------- Boot & Scheduler

\* Initial boot: installCrashHandlers + logBootLine writes breadcrumb="running",
\* bootstrapReference initial sync succeeds (writes .scheduler.json), scheduler.start() arms intervalMs.
BootCliSyncOk ==
  /\ proc = "boot"
  /\ proc' = "repl"
  /\ breadcrumb' = "running"
  /\ schedPhase' = "armed-ok"
  /\ bootSyncFailed' = FALSE
  /\ UNCHANGED <<
       lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replActive, replLinesStarted, turnLock, flushLock, drainState,
       flushEverChained, memState, resetIntent, overAdvanced
     >>

\* Initial boot where bootstrapReference initial sync fails (no .scheduler.json written).
\* scheduler.start() sets nextDelay = 0 unless SchedulerDelaysOnMissingState holds.
BootCliSyncFailed ==
  /\ proc = "boot"
  /\ proc' = "repl"
  /\ breadcrumb' = "running"
  /\ schedPhase' = IF SchedulerDelaysOnMissingState THEN "armed-after-fail" ELSE "armed-zero"
  /\ bootSyncFailed' = TRUE
  /\ UNCHANGED <<
       lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replActive, replLinesStarted, turnLock, flushLock, drainState,
       flushEverChained, memState, resetIntent, overAdvanced
     >>

\* Scheduler timer fires (scheduler.ts:80-83): clears timerHandle = null and awaits runSync.
SchedulerTickFires ==
  /\ proc = "repl"
  /\ schedPhase \in {"armed-ok", "armed-after-fail", "armed-zero"}
  /\ schedPhase' = "ticking"
  /\ UNCHANGED <<
       proc, breadcrumb, lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replActive, replLinesStarted, bootSyncFailed, turnLock, flushLock, drainState,
       flushEverChained, memState, resetIntent, overAdvanced
     >>

\* Re-entrant scheduler.start() called while runSync is in flight (timerHandle === null).
\* Without a running/started latch, start() schedules a second concurrent timer loop.
SchedulerReentrantStart ==
  /\ proc = "repl"
  /\ schedPhase = "ticking"
  /\ schedPhase' = IF SchedulerStartGuardsRunning THEN "reentered-ok" ELSE "dup-loops"
  /\ UNCHANGED <<
       proc, breadcrumb, lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replActive, replLinesStarted, bootSyncFailed, turnLock, flushLock, drainState,
       flushEverChained, memState, resetIntent, overAdvanced
     >>

\* In-flight scheduled runSync finishes and re-arms next tick (unless stopped).
SchedulerTickFinishes ==
  /\ proc = "repl"
  /\ schedPhase \in {"ticking", "reentered-ok"}
  /\ schedPhase' = "done"
  /\ UNCHANGED <<
       proc, breadcrumb, lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replActive, replLinesStarted, bootSyncFailed, turnLock, flushLock, drainState,
       flushEverChained, memState, resetIntent, overAdvanced
     >>

\* ---------------------------------------------------------------- Terminal REPL & Session Lock

\* User sends a line in CLI REPL (run-binary.ts:681-726).
\* First line acquires withSessionLock("cli") for engine.chat; a second line arriving
\* before the first finishes runs concurrently unless ReplSerializesLines holds.
ReplLineStarts ==
  /\ proc = "repl"
  /\ replLinesStarted < 2
  /\ ReplSerializesLines => replActive = 0
  /\ replActive < 2
  /\ replActive' = replActive + 1
  /\ replLinesStarted' = replLinesStarted + 1
  /\ turnLock' = IF turnLock = "idle" THEN "in-turn" ELSE turnLock
  /\ UNCHANGED <<
       proc, breadcrumb, lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       schedPhase, bootSyncFailed, flushLock, drainState, flushEverChained,
       memState, resetIntent, overAdvanced
     >>

\* Inside an in-flight chat() turn (coach-agent.ts:949 or :1044), queueFlush chains
\* a background memory flush onto withSessionLock("cli") behind the active turn P1.
TurnQueuesFlush ==
  /\ proc \in {"repl", "closing"}
  /\ turnLock = "in-turn"
  /\ flushLock = "none"
  /\ flushLock' = "chained"
  /\ flushEverChained' = TRUE
  /\ UNCHANGED <<
       proc, breadcrumb, lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replActive, replLinesStarted, schedPhase, bootSyncFailed, turnLock, drainState,
       memState, resetIntent, overAdvanced
     >>

\* Active chat() turn finishes and releases P1.
\* If P2 was chained behind P1, P2 begins running.
\* If drainSessionLocks() only snapshotted [P1] (DrainLoopsUntilLocksSettle = FALSE),
\* drain settles prematurely while P2 is still running.
TurnFinishes ==
  /\ proc \in {"repl", "closing"}
  /\ replActive > 0
  /\ replActive' = replActive - 1
  /\ IF turnLock = "in-turn"
     THEN /\ turnLock' = "done"
          /\ flushLock' = IF flushLock = "chained" THEN "running" ELSE flushLock
          /\ drainState' =
               IF drainState = "wait-p1"
               THEN IF flushLock = "chained" /\ DrainLoopsUntilLocksSettle
                    THEN "wait-p2"
                    ELSE "settled"
               ELSE drainState
     ELSE UNCHANGED <<turnLock, flushLock, drainState>>
  /\ UNCHANGED <<
       proc, breadcrumb, lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replLinesStarted, schedPhase, bootSyncFailed, flushEverChained,
       memState, resetIntent, overAdvanced
     >>

\* Chained background queueFlush P2 completes.
QueuedFlushFinishes ==
  /\ proc \in {"repl", "closing"}
  /\ flushLock = "running"
  /\ flushLock' = "done"
  /\ drainState' = IF drainState = "wait-p2" THEN "settled" ELSE drainState
  /\ UNCHANGED <<
       proc, breadcrumb, lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replActive, replLinesStarted, schedPhase, bootSyncFailed, turnLock, flushEverChained,
       memState, resetIntent, overAdvanced
     >>

\* ---------------------------------------------------------------- Memory Flush & Reset Archives

\* Pre-compaction trim flush fails during a turn: deferUnflushed stores older messages
\* in RAM pendingFlushMessages (coach-agent.ts:989-1015).
TrimFlushFailsDeferRam ==
  /\ proc = "repl"
  /\ memState = "clean"
  /\ resetIntent = "none"
  /\ memState' = "ram-only"
  /\ UNCHANGED <<
       proc, breadcrumb, lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replActive, replLinesStarted, schedPhase, bootSyncFailed,
       turnLock, flushLock, drainState, flushEverChained, resetIntent, overAdvanced
     >>

\* Session becomes stale and resets (coach-agent.ts:924-934), archiving post-trim messages
\* to disk as a .reset .flush-pending archive while RAM pendingFlushMessages may still exist.
StaleResetArchivesDisk ==
  /\ proc = "repl"
  /\ memState = "ram-only"
  /\ memState' = "ram-and-disk"
  /\ UNCHANGED <<
       proc, breadcrumb, lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replActive, replLinesStarted, schedPhase, bootSyncFailed,
       turnLock, flushLock, drainState, flushEverChained, resetIntent, overAdvanced
     >>

\* Next turn runs recovery flush (coach-agent.ts:937-957).
\* When both ramPending and disk unflushed archive exist, passing [] for disk messages
\* while still calling markDiskFlushed() discards the disk archive without flushing it.
RecoveryFlushRuns ==
  /\ proc = "repl"
  /\ memState \in {"ram-and-disk", "disk-only"}
  /\ memState' =
       IF memState = "ram-and-disk" /\ ~RecoveryFlushMergesRamAndDisk
       THEN "dropped-disk"
       ELSE "flushed"
  /\ UNCHANGED <<
       proc, breadcrumb, lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replActive, replLinesStarted, schedPhase, bootSyncFailed,
       turnLock, flushLock, drainState, flushEverChained, resetIntent, overAdvanced
     >>

\* In-turn pre-compaction flush runs flushNewMessages(..., "pre-compaction", ..., [userTurnMessage])
\* (coach-agent.ts:730, 1156-1162), then the turn fails before appendTurn persists userTurnMessage.
\* Without bounding lastFlushMessageCount to persisted history.length, it over-advances past history.
PreCompactionTurnFails ==
  /\ proc = "repl"
  /\ overAdvanced = "none"
  /\ overAdvanced' =
       IF PreCompactionFlushBoundsCountToHistory THEN "checked-ok" ELSE "over-advanced"
  /\ UNCHANGED <<
       proc, breadcrumb, lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replActive, replLinesStarted, schedPhase, bootSyncFailed,
       turnLock, flushLock, drainState, flushEverChained, memState, resetIntent
     >>

\* Explicit resetSession (coach-agent.ts:2098-2110) fails its pre-reset flush, writes a
\* ResetIntentRecord with flushPending=true in ConversationStore, and the process crashes
\* before finishReset executes.
ExplicitResetCrashesMidIntent ==
  /\ proc = "repl"
  /\ memState = "clean"
  /\ resetIntent = "none"
  /\ proc' = "crashed"
  /\ breadcrumb' = "unclean"
  /\ lastExitClean' = FALSE
  /\ resetIntent' = "explicit-pending"
  /\ replActive' = 0
  /\ schedPhase' = "stopped"
  /\ turnLock' = "idle"
  /\ flushLock' = "none"
  /\ drainState' = "idle"
  /\ UNCHANGED <<
       falseUncleanWarn, deathEntries, reentryAttempted, replLinesStarted,
       bootSyncFailed, flushEverChained, memState, overAdvanced
     >>

\* ---------------------------------------------------------------- Clean CLI Exit & Reboot

\* User exits CLI cleanly (/quit, /exit, or EOF -> rl.on("close") -> closeRuntime()).
\* Stops scheduler and invokes engine.settle() -> drainSessionLocks(), which snapshots locks.
CliCloseStarts ==
  /\ proc = "repl"
  /\ proc' = "closing"
  /\ schedPhase' = IF schedPhase = "dup-loops" THEN "dup-loops" ELSE "stopped"
  /\ drainState' =
       IF flushLock \in {"chained", "running"} THEN "wait-p2"
       ELSE IF turnLock = "in-turn" THEN "wait-p1"
       ELSE "settled"
  /\ UNCHANGED <<
       breadcrumb, lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replActive, replLinesStarted, bootSyncFailed, turnLock, flushLock,
       flushEverChained, memState, resetIntent, overAdvanced
     >>

\* closeRuntime() finishes draining and calls process.exit(0) (run-binary.ts:673-677).
\* Only clears last-run.json if CliCloseMarksCleanShutdown holds.
CliProcessExits ==
  /\ proc = "closing"
  /\ drainState = "settled"
  /\ proc' = "exited"
  /\ lastExitClean' = TRUE
  /\ breadcrumb' = IF CliCloseMarksCleanShutdown THEN "none" ELSE breadcrumb
  /\ replActive' = 0
  /\ schedPhase' = IF schedPhase = "dup-loops" THEN "dup-loops" ELSE "stopped"
  /\ turnLock' = "idle"
  /\ UNCHANGED <<
       falseUncleanWarn, deathEntries, reentryAttempted, replLinesStarted,
       bootSyncFailed, flushLock, drainState, flushEverChained,
       memState, resetIntent, overAdvanced
     >>

\* ---------------------------------------------------------------- Crash Handler Re-entrancy Latch

\* Uncaught exception or unhandled rejection triggers process-guard.ts onDeath.
UncaughtExceptionFires ==
  /\ proc = "repl"
  /\ proc' = "crashing"
  /\ deathEntries' = 1
  /\ breadcrumb' = "unclean"
  /\ lastExitClean' = FALSE
  /\ replActive' = 0
  /\ schedPhase' = IF schedPhase = "dup-loops" THEN "dup-loops" ELSE "stopped"
  /\ turnLock' = "idle"
  /\ flushLock' = "none"
  /\ drainState' = "idle"
  /\ UNCHANGED <<
       falseUncleanWarn, reentryAttempted, replLinesStarted, bootSyncFailed,
       flushEverChained, memState, resetIntent, overAdvanced
     >>

\* A second error fires while onDeath is running (e.g., throw inside logging/exit hook).
\* With CrashHandlerChecksLatch (if (crashing) return; crashing = true;), re-entry is blocked.
CrashHandlerReenters ==
  /\ proc = "crashing"
  /\ ~reentryAttempted
  /\ reentryAttempted' = TRUE
  /\ deathEntries' = IF CrashHandlerChecksLatch THEN deathEntries ELSE deathEntries + 1
  /\ proc' = "crashed"
  /\ UNCHANGED <<
       breadcrumb, lastExitClean, falseUncleanWarn, replActive, replLinesStarted,
       schedPhase, bootSyncFailed, turnLock, flushLock, drainState,
       flushEverChained, memState, resetIntent, overAdvanced
     >>

\* onDeath finishes process.exit(1) without a re-entrant throw.
CrashHandlerExits ==
  /\ proc = "crashing"
  /\ proc' = "crashed"
  /\ UNCHANGED <<
       breadcrumb, lastExitClean, falseUncleanWarn, deathEntries, reentryAttempted,
       replActive, replLinesStarted, schedPhase, bootSyncFailed,
       turnLock, flushLock, drainState, flushEverChained,
       memState, resetIntent, overAdvanced
     >>

\* ---------------------------------------------------------------- Reboot & Crash Recovery

\* Next CLI launch runs logBootLine (process-guard.ts:81-102) and recoverIntent
\* (conversation-store.ts:449-460) if an incomplete reset intent remained on disk.
RebootCli ==
  /\ proc \in {"exited", "crashed"}
  /\ proc' = "rebooted"
  /\ falseUncleanWarn' = (lastExitClean /\ breadcrumb /= "none")
  /\ breadcrumb' = "running"
  /\ IF resetIntent = "explicit-pending"
     THEN /\ resetIntent' = "none"
          /\ memState' =
               IF RecoverIntentPreservesFlushPending THEN "disk-only" ELSE "dropped-disk"
     ELSE UNCHANGED <<resetIntent, memState>>
  /\ UNCHANGED <<
       lastExitClean, deathEntries, reentryAttempted, replActive, replLinesStarted,
       schedPhase, bootSyncFailed, turnLock, flushLock, drainState,
       flushEverChained, overAdvanced
     >>

Next ==
  \/ BootCliSyncOk
  \/ BootCliSyncFailed
  \/ SchedulerTickFires
  \/ SchedulerReentrantStart
  \/ SchedulerTickFinishes
  \/ ReplLineStarts
  \/ TurnQueuesFlush
  \/ TurnFinishes
  \/ QueuedFlushFinishes
  \/ TrimFlushFailsDeferRam
  \/ StaleResetArchivesDisk
  \/ RecoveryFlushRuns
  \/ PreCompactionTurnFails
  \/ ExplicitResetCrashesMidIntent
  \/ CliCloseStarts
  \/ CliProcessExits
  \/ UncaughtExceptionFires
  \/ CrashHandlerReenters
  \/ CrashHandlerExits
  \/ RebootCli

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Finding CLI-1 (HIGH):
\* Exiting CLI REPL cleanly (/quit or rl.close()) clears last-run.json so the
\* next boot does not falsely log previous_run_unclean.
CleanCliExitClearsCrashBreadcrumb ==
  ~falseUncleanWarn

\* Finding CLI-2 (HIGH):
\* At most one CLI REPL line executes at a time.
ReplSerializesInputLines ==
  replActive <= 1

\* Finding CLI-3 (MEDIUM):
\* After a failed initial bootstrapReference sync, Scheduler waits intervalMs
\* (never 0ms), and calling start() during an in-flight tick never spawns a
\* second concurrent timer loop.
SchedulerWaitsAfterFailedBootAndNoDuplicateLoops ==
  schedPhase \notin {"armed-zero", "dup-loops"}

\* Finding CLI-5 (HIGH):
\* Neither an in-RAM pendingFlushMessages buffer nor a .reset .flush-pending disk
\* archive is ever discarded without flushing (including across reset intent recovery),
\* and a failed pre-compaction turn never over-advances lastFlushMessageCount past
\* persisted history.
StaleResetNeverDropsUnflushedArchive ==
  memState /= "dropped-disk" /\ overAdvanced /= "over-advanced"

\* Finding CLI-7 (HIGH):
\* drainSessionLocks() during CLI shutdown waits for any queueFlush chained onto
\* locks by an in-flight turn before settling and calling process.exit(0).
ShutdownDrainsChainedSessionFlush ==
  (drainState = "settled" \/ proc = "exited") => flushLock \notin {"chained", "running"}

\* Regression Guard (holds on 161fde5cb):
\* A throw inside a crash handler never re-enters onDeath twice.
CrashHandlerReentrancyLatch ==
  deathEntries <= 1

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessCleanCliReboot ==
  ~(proc = "rebooted" /\ lastExitClean)

WitnessReplTwoLines ==
  ~(replLinesStarted = 2)

WitnessSchedulerFailedBootAndReentrant ==
  ~(bootSyncFailed /\ schedPhase \in {"done", "dup-loops"})

WitnessMemoryRecoveryAndPreCompaction ==
  ~(memState \in {"flushed", "dropped-disk"} /\ overAdvanced \in {"checked-ok", "over-advanced"})

WitnessShutdownWithChainedFlush ==
  ~(proc = "exited" /\ flushEverChained)

WitnessCrashReentryAttempted ==
  ~(reentryAttempted /\ proc = "crashed")

====
