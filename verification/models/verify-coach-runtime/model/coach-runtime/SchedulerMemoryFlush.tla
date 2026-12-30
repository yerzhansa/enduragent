---- MODULE SchedulerMemoryFlush ----
EXTENDS Naturals

\* Sync Scheduler, Session Lock Drain, and Memory Flush / Reset Archive Durability.
\*
\* Code anchors (sync commit 161fde5cb):
\*   - packages/core/src/reference/runtime.ts: bootstrapReference
\*   - packages/core/src/reference/sync/scheduler.ts:
\*       Scheduler.start, Scheduler.stop, Scheduler.scheduleNext
\*   - packages/engine/src/agent/session-lock.ts:
\*       withSessionLock, drainSessionLocks
\*   - packages/engine/src/agent/coach-agent.ts:
\*       flushNewMessages, queueFlush, settle,
\*       chat (stale reset, recovery flush + pre-compaction)
\*   - packages/core/src/agent/conversation-store.ts:
\*       resetConversation, finishReset, recoverIntent

CONSTANTS
  SchedulerDelaysOnMissingState,           \* scheduler.ts: missing .scheduler.json waits intervalMs
  SchedulerStartGuardsRunning,             \* scheduler.ts: start() guards in-flight tick
  DrainLoopsUntilLocksSettle,              \* session-lock.ts: drainSessionLocks loops over chained locks
  RecoveryFlushMergesRamAndDisk,           \* coach-agent.ts: recovery flush keeps disk archive when ramPending > 0
  PreCompactionFlushBoundsCountToHistory,  \* coach-agent.ts: pre-compaction flush does not over-advance past history
  RecoverIntentPreservesFlushPending       \* conversation-store.ts: recoverIntent finishes the reset flush-pending

VARIABLES
  proc,              \* "boot" | "running" | "closing" | "exited" | "crashed" | "rebooted"
  schedPhase,        \* "idle" | "armed-ok" | "armed-after-fail" | "armed-zero"
                     \* | "ticking" | "reentered-ok" | "dup-loops" | "done" | "stopped"
  bootSyncFailed,    \* TRUE if initial bootstrapReference sync failed
  turnLock,          \* "idle" | "in-turn" | "done" (P1 on session-lock)
  flushLock,         \* "none" | "chained" | "running" | "done" (P2 chained by queueFlush)
  drainState,        \* "idle" | "wait-p1" | "wait-p2" | "settled" (drainSessionLocks)
  flushEverChained,  \* TRUE if queueFlush chained P2 onto locks during an active turn
  memState,          \* "clean" | "ram-only" | "ram-and-disk" | "disk-only" | "flushed" | "dropped-disk"
  resetIntent,       \* On-disk reset intent: "none" | "pending"
  overAdvanced       \* "none" | "checked-ok" | "over-advanced" (pre-compaction lastFlushMessageCount)

vars == <<
  proc, schedPhase, bootSyncFailed, turnLock, flushLock, drainState,
  flushEverChained, memState, resetIntent, overAdvanced
>>

TypeOK ==
  /\ proc \in {"boot", "running", "closing", "exited", "crashed", "rebooted"}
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
  /\ resetIntent \in {"none", "pending"}
  /\ overAdvanced \in {"none", "checked-ok", "over-advanced"}

Init ==
  /\ proc = "boot"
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

\* Initial boot: bootstrapReference initial sync succeeds (writes .scheduler.json),
\* scheduler.start() arms intervalMs.
BootSyncOk ==
  /\ proc = "boot"
  /\ proc' = "running"
  /\ schedPhase' = "armed-ok"
  /\ bootSyncFailed' = FALSE
  /\ UNCHANGED <<
       turnLock, flushLock, drainState, flushEverChained, memState, resetIntent,
       overAdvanced
     >>

\* Initial boot where bootstrapReference initial sync fails (no .scheduler.json written).
\* scheduler.start() sets nextDelay = 0 unless SchedulerDelaysOnMissingState holds.
BootSyncFailed ==
  /\ proc = "boot"
  /\ proc' = "running"
  /\ schedPhase' = IF SchedulerDelaysOnMissingState THEN "armed-after-fail" ELSE "armed-zero"
  /\ bootSyncFailed' = TRUE
  /\ UNCHANGED <<
       turnLock, flushLock, drainState, flushEverChained, memState, resetIntent,
       overAdvanced
     >>

\* Scheduler timer fires (scheduler.ts:80-83): clears timerHandle = null and awaits runSync.
SchedulerTickFires ==
  /\ proc = "running"
  /\ schedPhase \in {"armed-ok", "armed-after-fail", "armed-zero"}
  /\ schedPhase' = "ticking"
  /\ UNCHANGED <<
       proc, bootSyncFailed, turnLock, flushLock, drainState, flushEverChained,
       memState, resetIntent, overAdvanced
     >>

\* Re-entrant scheduler.start() called while runSync is in flight (timerHandle === null).
\* Without a running/started latch, start() schedules a second concurrent timer loop.
SchedulerReentrantStart ==
  /\ proc = "running"
  /\ schedPhase = "ticking"
  /\ schedPhase' = IF SchedulerStartGuardsRunning THEN "reentered-ok" ELSE "dup-loops"
  /\ UNCHANGED <<
       proc, bootSyncFailed, turnLock, flushLock, drainState, flushEverChained,
       memState, resetIntent, overAdvanced
     >>

\* In-flight scheduled runSync finishes and re-arms next tick (unless stopped).
SchedulerTickFinishes ==
  /\ proc = "running"
  /\ schedPhase \in {"ticking", "reentered-ok"}
  /\ schedPhase' = "done"
  /\ UNCHANGED <<
       proc, bootSyncFailed, turnLock, flushLock, drainState, flushEverChained,
       memState, resetIntent, overAdvanced
     >>

\* ---------------------------------------------------------------- Turns & Session Lock

\* The athlete sends a message: engine.chat acquires withSessionLock(chatId).
TurnStarts ==
  /\ proc = "running"
  /\ turnLock = "idle"
  /\ turnLock' = "in-turn"
  /\ UNCHANGED <<
       proc, schedPhase, bootSyncFailed, flushLock, drainState, flushEverChained,
       memState, resetIntent, overAdvanced
     >>

\* Inside an in-flight chat() turn (coach-agent.ts:949 or :1044), queueFlush chains
\* a background memory flush onto withSessionLock(chatId) behind the active turn P1.
TurnQueuesFlush ==
  /\ proc \in {"running", "closing"}
  /\ turnLock = "in-turn"
  /\ flushLock = "none"
  /\ flushLock' = "chained"
  /\ flushEverChained' = TRUE
  /\ UNCHANGED <<
       proc, schedPhase, bootSyncFailed, turnLock, drainState, memState,
       resetIntent, overAdvanced
     >>

\* Active chat() turn finishes and releases P1.
\* If P2 was chained behind P1, P2 begins running.
\* If drainSessionLocks() only snapshotted [P1] (DrainLoopsUntilLocksSettle = FALSE),
\* drain settles prematurely while P2 is still running.
TurnFinishes ==
  /\ proc \in {"running", "closing"}
  /\ turnLock = "in-turn"
  /\ turnLock' = "done"
  /\ flushLock' = IF flushLock = "chained" THEN "running" ELSE flushLock
  /\ drainState' =
       IF drainState = "wait-p1"
       THEN IF flushLock = "chained" /\ DrainLoopsUntilLocksSettle
            THEN "wait-p2"
            ELSE "settled"
       ELSE drainState
  /\ UNCHANGED <<
       proc, schedPhase, bootSyncFailed, flushEverChained, memState, resetIntent,
       overAdvanced
     >>

\* Chained background queueFlush P2 completes.
QueuedFlushFinishes ==
  /\ proc \in {"running", "closing"}
  /\ flushLock = "running"
  /\ flushLock' = "done"
  /\ drainState' = IF drainState = "wait-p2" THEN "settled" ELSE drainState
  /\ UNCHANGED <<
       proc, schedPhase, bootSyncFailed, turnLock, flushEverChained, memState,
       resetIntent, overAdvanced
     >>

\* ---------------------------------------------------------------- Memory Flush & Reset Archives

\* Pre-compaction trim flush fails during a turn: deferUnflushed stores older messages
\* in RAM pendingFlushMessages (coach-agent.ts:989-1015).
TrimFlushFailsDeferRam ==
  /\ proc = "running"
  /\ memState = "clean"
  /\ resetIntent = "none"
  /\ memState' = "ram-only"
  /\ UNCHANGED <<
       proc, schedPhase, bootSyncFailed, turnLock, flushLock, drainState,
       flushEverChained, resetIntent, overAdvanced
     >>

\* Session becomes stale and resets (coach-agent.ts:924-934), archiving post-trim messages
\* to disk as a .reset .flush-pending archive while RAM pendingFlushMessages may still exist.
StaleResetArchivesDisk ==
  /\ proc = "running"
  /\ memState = "ram-only"
  /\ memState' = "ram-and-disk"
  /\ UNCHANGED <<
       proc, schedPhase, bootSyncFailed, turnLock, flushLock, drainState,
       flushEverChained, resetIntent, overAdvanced
     >>

\* Next turn runs recovery flush (coach-agent.ts:937-957).
\* When both ramPending and disk unflushed archive exist, passing [] for disk messages
\* while still calling markDiskFlushed() discards the disk archive without flushing it.
RecoveryFlushRuns ==
  /\ proc = "running"
  /\ memState \in {"ram-and-disk", "disk-only"}
  /\ memState' =
       IF memState = "ram-and-disk" /\ ~RecoveryFlushMergesRamAndDisk
       THEN "dropped-disk"
       ELSE "flushed"
  /\ UNCHANGED <<
       proc, schedPhase, bootSyncFailed, turnLock, flushLock, drainState,
       flushEverChained, resetIntent, overAdvanced
     >>

\* In-turn pre-compaction flush runs flushNewMessages(..., "pre-compaction", ..., [userTurnMessage])
\* (coach-agent.ts:730, 1156-1162), then the turn fails before appendTurn persists userTurnMessage.
\* Without bounding lastFlushMessageCount to persisted history.length, it over-advances past history.
PreCompactionTurnFails ==
  /\ proc = "running"
  /\ overAdvanced = "none"
  /\ overAdvanced' =
       IF PreCompactionFlushBoundsCountToHistory THEN "checked-ok" ELSE "over-advanced"
  /\ UNCHANGED <<
       proc, schedPhase, bootSyncFailed, turnLock, flushLock, drainState,
       flushEverChained, memState, resetIntent
     >>

\* A turn finds a stale session and resets it (coach-agent.ts chat). ConversationStore writes
\* a ResetIntentRecord, and the process crashes before finishReset executes. An intent that
\* an older version left on disk with reason "explicit-reset" is recovered the same way.
StaleResetCrashesMidIntent ==
  /\ proc = "running"
  /\ turnLock = "in-turn"
  /\ memState = "clean"
  /\ resetIntent = "none"
  /\ proc' = "crashed"
  /\ resetIntent' = "pending"
  /\ schedPhase' = "stopped"
  /\ turnLock' = "idle"
  /\ flushLock' = "none"
  /\ drainState' = "idle"
  /\ UNCHANGED <<
       bootSyncFailed, flushEverChained, memState, overAdvanced
     >>

\* ---------------------------------------------------------------- Clean Exit

\* The coach shuts down cleanly: it stops the scheduler and invokes
\* engine.settle() -> drainSessionLocks(), which snapshots locks.
CloseStarts ==
  /\ proc = "running"
  /\ proc' = "closing"
  /\ schedPhase' = IF schedPhase = "dup-loops" THEN "dup-loops" ELSE "stopped"
  /\ drainState' =
       IF flushLock \in {"chained", "running"} THEN "wait-p2"
       ELSE IF turnLock = "in-turn" THEN "wait-p1"
       ELSE "settled"
  /\ UNCHANGED <<
       bootSyncFailed, turnLock, flushLock, flushEverChained, memState,
       resetIntent, overAdvanced
     >>

\* The drain settles and the process exits.
ProcessExits ==
  /\ proc = "closing"
  /\ drainState = "settled"
  /\ proc' = "exited"
  /\ schedPhase' = IF schedPhase = "dup-loops" THEN "dup-loops" ELSE "stopped"
  /\ turnLock' = "idle"
  /\ UNCHANGED <<
       bootSyncFailed, flushLock, drainState, flushEverChained, memState,
       resetIntent, overAdvanced
     >>

\* ---------------------------------------------------------------- Reboot & Crash Recovery

\* The next start runs recoverIntent (conversation-store.ts:449-460) if an
\* incomplete reset intent remained on disk.
Reboot ==
  /\ proc \in {"exited", "crashed"}
  /\ proc' = "rebooted"
  /\ IF resetIntent = "pending"
     THEN /\ resetIntent' = "none"
          /\ memState' =
               IF RecoverIntentPreservesFlushPending THEN "disk-only" ELSE "dropped-disk"
     ELSE UNCHANGED <<resetIntent, memState>>
  /\ UNCHANGED <<
       schedPhase, bootSyncFailed, turnLock, flushLock, drainState,
       flushEverChained, overAdvanced
     >>

Next ==
  \/ BootSyncOk
  \/ BootSyncFailed
  \/ SchedulerTickFires
  \/ SchedulerReentrantStart
  \/ SchedulerTickFinishes
  \/ TurnStarts
  \/ TurnQueuesFlush
  \/ TurnFinishes
  \/ QueuedFlushFinishes
  \/ TrimFlushFailsDeferRam
  \/ StaleResetArchivesDisk
  \/ RecoveryFlushRuns
  \/ PreCompactionTurnFails
  \/ StaleResetCrashesMidIntent
  \/ CloseStarts
  \/ ProcessExits
  \/ Reboot

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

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
\* drainSessionLocks() during shutdown waits for any queueFlush chained onto
\* locks by an in-flight turn before it settles and the process exits.
ShutdownDrainsChainedSessionFlush ==
  (drainState = "settled" \/ proc = "exited") => flushLock \notin {"chained", "running"}

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessSchedulerFailedBootAndReentrant ==
  ~(bootSyncFailed /\ schedPhase \in {"done", "dup-loops"})

WitnessMemoryRecoveryAndPreCompaction ==
  ~(memState \in {"flushed", "dropped-disk"} /\ overAdvanced \in {"checked-ok", "over-advanced"})

WitnessShutdownWithChainedFlush ==
  ~(proc = "exited" /\ flushEverChained)

====
