------------------------- MODULE CoachTimelineWriters -------------------------
(*
 * ADR-0093 (one continuous Coach conversation): every writer of the "desktop"
 * SQLite timeline, interleaved and crashed. The writers are the startup move
 * and "Try again" (runImport), Delete history, a live turn, proactive card
 * posts and resolves, the card answers "Ride as planned" and the compact
 * workout change's "Not now", background compaction, and daemon restarts.
 *
 * One step is the synchronous code between two awaits. One
 * repository.transaction is one step, because kernel-node's
 * openSqliteStorage queues every other statement behind an open transaction
 * (packages/kernel-node/src/sqlite/database.ts, transaction()).
 *
 * Mirrors:
 *   packages/coach/src/coach-timeline/wiring.ts
 *     createWriteHold (write, hold, release, settled), writeOnceMoved, cards,
 *     lockPausingWriters, runImport, start
 *   packages/coach/src/coach-timeline/delete-history.ts
 *     deleteConversationHistory, completeErasure, unfinishedErasure,
 *     finishUnfinishedErasure
 *   packages/coach/src/coach-timeline/importer.ts
 *     importCoachTimeline (modelScope = no coach_context_state row yet)
 *   packages/coach/src/coach-timeline/cards.ts
 *     resolve and answer (readCardEntry before the receipt)
 *   packages/coach/src/coach-timeline/sqlite-conversation-store.ts
 *     insert (the first entry writes coach_context_state)
 *   packages/kernel/src/coach-timeline/repository.ts
 *     recordErasure (through_seq), readPendingErasure, erase
 *   packages/engine/src/agent/compaction-scheduler.ts
 *     turnStarted (abort, block fire), fire, settled
 *   packages/coach/src/composition.ts
 *     await timeline.start() before operations; onMigrated -> proactive.start()
 *
 * Variables are records so that each step names only what it changes:
 *   db   what survives a restart: SQLite rows, legacy files
 *   run  what a restart loses: locks, holds, in-flight work
 *   bad  one flag per rule, set by the step that breaks it
 *   saw  one flag per witness, set by the step that reaches it
 *
 * Abstractions:
 *   - Time has two days: "old" (before a narrower Delete history cut-off) and
 *     "recent". An "older-than" erasure covers old entries; "everything"
 *     covers every entry that existed when it was recorded.
 *   - One live turn, one proactive card and its receipt, one compact workout
 *     change receipt (Not now), one block of migrated entries, one Delete
 *     history request, one restart.
 *   - Compaction is one opaque writer: a flush of the tail, then an episode.
 *     The flush watermark itself is in FlushWatermark.tla.
 *   - The chat queue check and the planning, attachment and daily-note
 *     cleanups of an erase are one step that can throw.
 *)
EXTENDS Naturals

CONSTANTS
  CardAnswerWaitsForMove,                  \* Holding guard (TRUE in current code)
  CardPostWaitsForMove,                    \* Holding guard (TRUE in current code)
  CardResolveWaitsForMove,                 \* Holding guard (TRUE in current code)
  CardSourcesStartAfterMove,               \* Holding guard (TRUE in current code)
  OperationsPublishedAfterStartupMove,     \* Holding guard (TRUE in current code)
  ImportFinishesErasureFirst,              \* Holding guard (TRUE in current code)
  LeftoverLegacyFilesMeanUnfinishedErasure,\* Holding guard (TRUE in current code)
  PauseHoldsCardWrites,                    \* Holding guard (TRUE in current code)
  PauseWaitsForRunningCardWrites,          \* Holding guard (TRUE in current code)
  PauseStopsCompaction,                    \* Holding guard (TRUE in current code)
  PauseWaitsForRunningCompaction,          \* Holding guard (TRUE in current code)
  ResolveNeedsPostedCard,                  \* Holding guard (TRUE in current code)
  ErasureBoundedBySeq,                     \* Holding guard (TRUE in current code)
  FailedEraseKeepsWritersPaused,           \* Finding TL-1 (FALSE in current code)
  EraseKeepsCardsWithReceipts              \* Finding TL-2 (FALSE in current code)

MaxSeq == 5
MaxTurns == 1
MaxRestarts == 1

Ids == {"migrated", "turn", "card", "receipt", "notNow"}
NoEntry == [st |-> "none", seq |-> 0, day |-> "old"]
NoErasure == [exists |-> FALSE, scope |-> "everything", through |-> 0, keepCard |-> FALSE]
CardOps == {"post", "resolve", "answerRide", "answerNotNow"}
CardWriting == {"checkMove", "checkCard", "insert"}

VARIABLES db, run, bad, saw

vars == <<db, run, bad, saw>>

FreshRun == [
  up |-> "booting",          \* "booting" | "starting" | "up" | "down" (start() threw)
  rpcUp |-> ~OperationsPublishedAfterStartupMove,  \* renderer RPCs reach the timeline
  started |-> FALSE,         \* proactive card sources started (onMigrated)
  lock |-> "free",           \* session lock for "desktop"
  cardHolds |-> 0,           \* createWriteHold holds
  compStops |-> 0,           \* ConversationCompactionScheduler.turns
  del |-> "idle",            \* Delete history step
  delScope |-> "everything",
  imp |-> "idle",            \* runImport step
  impStartup |-> FALSE,      \* runImport was called by start()
  turn |-> "idle",           \* live turn step
  cw |-> "idle",             \* card write step
  cwOp |-> "post",
  comp |-> "idle",           \* compaction job step
  compAborted |-> FALSE]

TypeOK ==
  /\ db.migration \in {"pending", "failed", "done"}
  /\ db.legacy \in BOOLEAN
  /\ db.ctx \in {"none", "import", "live", "card"}
  /\ \A i \in Ids : /\ db.ent[i].st \in {"none", "present", "erased"}
                    /\ db.ent[i].seq \in 0..MaxSeq
                    /\ db.ent[i].day \in {"old", "recent"}
  /\ db.nextSeq \in 1..(MaxSeq + 1)
  /\ db.now \in {"old", "recent"}
  /\ db.erasure.exists \in BOOLEAN
  /\ db.erasure.scope \in {"everything", "narrow"}
  /\ db.erasure.through \in 0..MaxSeq
  /\ db.erasure.keepCard \in BOOLEAN
  /\ db.deletes \in 0..1
  /\ db.turns \in 0..MaxTurns
  /\ db.restarts \in 0..MaxRestarts
  /\ run.up \in {"booting", "starting", "up", "down"}
  /\ run.rpcUp \in BOOLEAN
  /\ run.started \in BOOLEAN
  /\ run.lock \in {"free", "turn", "delete", "import"}
  /\ run.cardHolds \in 0..3
  /\ run.compStops \in 0..3
  /\ run.del \in {"idle", "waitLock", "settle", "recorded", "files", "retry"}
  /\ run.delScope \in {"everything", "narrow"}
  /\ run.imp \in {"idle", "waitLock", "settle", "eraseFiles", "eraseCommit", "import",
                  "release", "retry"}
  /\ run.impStartup \in BOOLEAN
  /\ run.turn \in {"idle", "waitLock", "write"}
  /\ run.cw \in {"idle", "waitHold"} \cup CardWriting
  /\ run.cwOp \in CardOps
  /\ run.comp \in {"idle", "flushing", "committing"}
  /\ run.compAborted \in BOOLEAN

----------------------------------------------------------------------------
(* Which entries an erasure covers. *)

\* What the athlete asked to erase: entries that existed when the erasure row
\* was written (seq <= through_seq) and are older than the cut-off.
Covered(i) ==
  /\ db.erasure.exists
  /\ db.ent[i].st = "present"
  /\ db.ent[i].seq <= db.erasure.through
  /\ (db.erasure.scope = "everything" \/ db.ent[i].day = "old")
  /\ ~(i = "card" /\ db.erasure.keepCard)

\* Ground truth: the erase the athlete asked for has not finished.
Unfinished == db.erasure.exists /\ (db.legacy \/ \E i \in Ids : Covered(i))

\* unfinishedErasure(): readPendingErasure(), else the latest erasure while
\* legacy desktop files remain.
DetectsUnfinished ==
  /\ db.erasure.exists
  /\ \/ \E i \in Ids : Covered(i)
     \/ LeftoverLegacyFilesMeanUnfinishedErasure /\ db.legacy

\* repository.erase(): DELETE ... WHERE seq <= through_seq AND occurred_at_ms < before_ms.
EraseHits(i) ==
  /\ db.erasure.exists
  /\ db.ent[i].st = "present"
  /\ (ErasureBoundedBySeq => db.ent[i].seq <= db.erasure.through)
  /\ (db.erasure.scope = "everything" \/ db.ent[i].day = "old")
  /\ ~(i = "card" /\ db.erasure.keepCard)

ErasedEntries ==
  [i \in Ids |-> IF EraseHits(i) THEN [db.ent[i] EXCEPT !.st = "erased"] ELSE db.ent[i]]

ErasedLater == \E i \in Ids : EraseHits(i) /\ db.ent[i].seq > db.erasure.through

KeptLater == \E i \in Ids : /\ db.ent[i].st = "present"
                            /\ db.ent[i].seq > db.erasure.through
                            /\ ~EraseHits(i)

ErasedPair == EraseHits("card") /\ EraseHits("receipt")

----------------------------------------------------------------------------
(* lockPausingWriters: compaction.turnStarted(); cardWrites.hold(); session lock;
   await compaction.settled() and cardWrites.settled(); finally turnEnded(), release(). *)

HoldAdd == IF PauseHoldsCardWrites THEN 1 ELSE 0
StopAdd == IF PauseStopsCompaction THEN 1 ELSE 0

WritersSettled ==
  /\ (PauseWaitsForRunningCardWrites => run.cw \notin CardWriting)
  /\ (PauseWaitsForRunningCompaction => run.comp = "idle")

----------------------------------------------------------------------------

Init ==
  /\ db \in [migration: {"pending"},
             legacy: BOOLEAN,
             ctx: {"none"},
             ent: {[i \in Ids |-> NoEntry]},
             nextSeq: {1},
             now: {"old"},
             erasure: {NoErasure},
             deletes: {0},
             turns: {0},
             restarts: {0}]
  /\ run = FreshRun
  /\ bad = [cardInitBeforeMove |-> FALSE,
            liveInitBeforeMove |-> FALSE,
            importWhileErasing |-> FALSE,
            cardWriteWhileErasing |-> FALSE,
            compactionWhileErasing |-> FALSE,
            erasedLaterEntry |-> FALSE]
  /\ saw = [refusedCardBeforeMove |-> FALSE,
            liveInitAfterFailedMove |-> FALSE,
            finishedErasureBeforeImport |-> FALSE,
            cardWriteAfterErasure |-> FALSE,
            erasedCardWithReceipt |-> FALSE,
            deleteDuringCompaction |-> FALSE,
            keptLaterEntry |-> FALSE]

\* A day passes: what was written so far becomes older than a narrower cut-off.
DayPasses ==
  /\ db.now = "old"
  /\ db' = [db EXCEPT !.now = "recent"]
  /\ UNCHANGED <<run, bad, saw>>

\* The daemon dies at any step; only db survives.
Restart ==
  /\ db.restarts < MaxRestarts
  /\ db' = [db EXCEPT !.restarts = @ + 1]
  /\ run' = FreshRun
  /\ UNCHANGED <<bad, saw>>

----------------------------------------------------------------------------
(* runImport: start() at daemon start, or retryConversationMigration (Try again). *)

StartupMoveBegins ==
  /\ run.up = "booting"
  /\ run.imp = "idle"
  /\ run' = [run EXCEPT !.up = "starting", !.imp = "waitLock", !.impStartup = TRUE,
                        !.cardHolds = @ + HoldAdd, !.compStops = @ + StopAdd,
                        !.compAborted = @ \/ (PauseStopsCompaction /\ run.comp # "idle")]
  /\ UNCHANGED <<db, bad, saw>>

TryAgain ==
  /\ run.up = "up"
  /\ run.rpcUp
  /\ db.migration = "failed"
  /\ run.imp = "idle"
  /\ run' = [run EXCEPT !.imp = "waitLock", !.impStartup = FALSE,
                        !.cardHolds = @ + HoldAdd, !.compStops = @ + StopAdd,
                        !.compAborted = @ \/ (PauseStopsCompaction /\ run.comp # "idle")]
  /\ UNCHANGED <<db, bad, saw>>

ImportTakesLock ==
  /\ run.imp \in {"waitLock", "retry"}
  /\ run.lock = "free"
  /\ run' = [run EXCEPT !.lock = "import",
                        !.imp = IF run.imp = "retry" THEN "eraseFiles" ELSE "settle"]
  /\ UNCHANGED <<db, bad, saw>>

ImportWritersSettled ==
  /\ run.imp = "settle"
  /\ WritersSettled
  /\ run' = [run EXCEPT !.imp = IF ImportFinishesErasureFirst /\ DetectsUnfinished
                                  THEN "eraseFiles" ELSE "import"]
  /\ UNCHANGED <<db, bad, saw>>

\* finishUnfinishedErasure -> completeErasure: cleanups, then deleteLegacyDesktopFiles.
ImportErasesFiles ==
  /\ run.imp = "eraseFiles"
  /\ db' = [db EXCEPT !.legacy = FALSE]
  /\ run' = [run EXCEPT !.imp = "eraseCommit"]
  /\ UNCHANGED <<bad, saw>>

ImportCommitsErase ==
  /\ run.imp = "eraseCommit"
  /\ db' = [db EXCEPT !.ent = ErasedEntries]
  /\ run' = [run EXCEPT !.imp = "import"]
  /\ bad' = [bad EXCEPT !.erasedLaterEntry = @ \/ ErasedLater]
  /\ saw' = [saw EXCEPT !.finishedErasureBeforeImport = TRUE,
                        !.erasedCardWithReceipt = @ \/ ErasedPair,
                        !.keptLaterEntry = @ \/ KeptLater]

\* A cleanup or file removal inside finishUnfinishedErasure throws.
ImportEraseThrows ==
  /\ run.imp \in {"eraseFiles", "eraseCommit"}
  /\ run' = IF run.impStartup
              \* start() rejects: the daemon stays down until a restart.
              THEN [run EXCEPT !.up = "down", !.rpcUp = FALSE, !.imp = "idle",
                               !.lock = "free", !.cardHolds = @ - HoldAdd,
                               !.compStops = @ - StopAdd]
              ELSE IF FailedEraseKeepsWritersPaused
                \* Fixed variant of TL-1 only: keep the writers paused and retry.
                THEN [run EXCEPT !.imp = "retry", !.lock = "free"]
                ELSE [run EXCEPT !.imp = "idle", !.lock = "free",
                                 !.cardHolds = @ - HoldAdd, !.compStops = @ - StopAdd]
  /\ UNCHANGED <<db, bad, saw>>

\* importCoachTimeline: one transaction; modelScope = no coach_context_state row.
ImportMoves ==
  /\ run.imp = "import"
  /\ \/ /\ db.migration = "done"
        /\ UNCHANGED db
     \/ /\ db.migration # "done"
        /\ ~db.legacy
        /\ db' = [db EXCEPT !.migration = "done"]
     \/ /\ db.migration # "done"
        /\ db.legacy
        /\ db.nextSeq <= MaxSeq
        /\ db' = [db EXCEPT !.ent["migrated"] = [st |-> "present", seq |-> db.nextSeq,
                                                 day |-> "old"],
                            !.nextSeq = @ + 1,
                            !.ctx = IF @ = "none" THEN "import" ELSE @,
                            !.migration = "done"]
     \/ /\ db.migration # "done"
        /\ db.legacy
        /\ db' = [db EXCEPT !.migration = "failed"]
  /\ run' = [run EXCEPT !.imp = "release"]
  /\ bad' = [bad EXCEPT !.importWhileErasing = @ \/ (db.migration # "done" /\ Unfinished)]
  /\ UNCHANGED saw

\* lockPausingWriters finally; then onMigrated (proactive.start()); start() returns.
ImportReleases ==
  /\ run.imp = "release"
  /\ run' = [run EXCEPT !.imp = "idle", !.lock = "free",
                        !.cardHolds = @ - HoldAdd, !.compStops = @ - StopAdd,
                        !.started = @ \/ ~CardSourcesStartAfterMove \/ db.migration = "done",
                        !.up = IF run.impStartup THEN "up" ELSE @,
                        !.rpcUp = IF run.impStartup THEN TRUE ELSE @]
  /\ UNCHANGED <<db, bad, saw>>

----------------------------------------------------------------------------
(* deleteConversationHistory *)

DeleteRequested(scope) ==
  /\ run.up # "down"
  /\ run.rpcUp
  /\ run.del = "idle"
  /\ db.deletes = 0
  /\ (scope = "narrow" => db.migration = "done")
  /\ run.lock # "turn"                              \* turnRunning() refuses
  /\ db' = [db EXCEPT !.deletes = 1]
  /\ run' = [run EXCEPT !.del = "waitLock", !.delScope = scope,
                        !.cardHolds = @ + HoldAdd, !.compStops = @ + StopAdd,
                        !.compAborted = @ \/ (PauseStopsCompaction /\ run.comp # "idle")]
  /\ saw' = [saw EXCEPT !.deleteDuringCompaction = @ \/ run.comp # "idle"]
  /\ UNCHANGED bad

DeleteTakesLock ==
  /\ run.del \in {"waitLock", "retry"}
  /\ run.lock = "free"
  /\ run' = [run EXCEPT !.lock = "delete",
                        !.del = IF run.del = "retry" THEN "recorded" ELSE "settle"]
  /\ UNCHANGED <<db, bad, saw>>

\* Writers settled; queue empty; cutBeforeSplitDecisions; recordErasure.
DeleteRecordsErasure ==
  /\ run.del = "settle"
  /\ WritersSettled
  /\ db' = [db EXCEPT !.erasure =
              [exists |-> TRUE,
               scope |-> run.delScope,
               through |-> db.nextSeq - 1,
               keepCard |-> /\ EraseKeepsCardsWithReceipts
                            /\ run.delScope = "narrow"
                            /\ db.ent["card"].st = "present"
                            /\ db.ent["card"].day = "old"
                            /\ db.ent["receipt"].st = "present"
                            /\ db.ent["receipt"].day = "recent"]]
  /\ run' = [run EXCEPT !.del = "recorded"]
  /\ UNCHANGED <<bad, saw>>

\* completeErasure: planning, attachment and daily-note cleanups, then deleteLegacyDesktopFiles.
DeleteErasesFiles ==
  /\ run.del = "recorded"
  /\ db' = [db EXCEPT !.legacy = FALSE]
  /\ run' = [run EXCEPT !.del = "files"]
  /\ UNCHANGED <<bad, saw>>

\* A cleanup, rmSync or the chat queue removal throws; the RPC rejects.
DeleteEraseThrows ==
  /\ run.del \in {"recorded", "files"}
  /\ run' = IF FailedEraseKeepsWritersPaused
              \* Fixed variant of TL-1 only: keep the writers paused and retry.
              THEN [run EXCEPT !.del = "retry", !.lock = "free"]
              ELSE [run EXCEPT !.del = "idle", !.lock = "free",
                               !.cardHolds = @ - HoldAdd, !.compStops = @ - StopAdd]
  /\ UNCHANGED <<db, bad, saw>>

\* repository.transaction(() => repository.erase(erasure)); afterErase; release.
DeleteCommitsErase ==
  /\ run.del = "files"
  /\ db' = [db EXCEPT !.ent = ErasedEntries]
  /\ run' = [run EXCEPT !.del = "idle", !.lock = "free",
                        !.cardHolds = @ - HoldAdd, !.compStops = @ - StopAdd]
  /\ bad' = [bad EXCEPT !.erasedLaterEntry = @ \/ ErasedLater]
  /\ saw' = [saw EXCEPT !.erasedCardWithReceipt = @ \/ ErasedPair,
                        !.keptLaterEntry = @ \/ KeptLater]

----------------------------------------------------------------------------
(* A live turn: withConversationTurn = compaction.turnStarted() + session lock. *)

TurnStarts ==
  /\ run.up # "down"
  /\ run.rpcUp
  /\ run.turn = "idle"
  /\ db.turns < MaxTurns
  /\ run' = [run EXCEPT !.turn = "waitLock", !.compStops = @ + 1,
                        !.compAborted = @ \/ run.comp # "idle"]
  /\ UNCHANGED <<db, bad, saw>>

TurnTakesLock ==
  /\ run.turn = "waitLock"
  /\ run.lock = "free"
  /\ run' = [run EXCEPT !.lock = "turn", !.turn = "write"]
  /\ UNCHANGED <<db, bad, saw>>

\* appendCompletedTurn -> insert (one transaction); the lock; turnEnded().
TurnCommits ==
  /\ run.turn = "write"
  /\ db.nextSeq <= MaxSeq
  /\ db' = [db EXCEPT !.ent["turn"] = [st |-> "present", seq |-> db.nextSeq, day |-> db.now],
                      !.nextSeq = @ + 1,
                      !.turns = @ + 1,
                      !.ctx = IF @ = "none" THEN "live" ELSE @]
  /\ run' = [run EXCEPT !.lock = "free", !.compStops = @ - 1, !.turn = "idle"]
  /\ bad' = [bad EXCEPT !.liveInitBeforeMove =
                          @ \/ (db.ctx = "none" /\ db.migration = "pending")]
  /\ saw' = [saw EXCEPT !.liveInitAfterFailedMove =
                          @ \/ (db.ctx = "none" /\ db.migration = "failed")]

----------------------------------------------------------------------------
(* Card writes: cards.post / resolve / answer -> writeOnceMoved -> cardWrites.write. *)

\* post: proactive card sources (after onMigrated) or the plan-calendar RPCs,
\* which post ride debriefs (plan-calendar-operations.ts, createRideDebriefs).
\* resolve: only the sync-problem source, queued behind proactive.start().
CardWriteAsked(op) ==
  /\ run.up # "down"
  /\ run.cw = "idle"
  /\ CASE op = "post" -> (run.started \/ run.rpcUp) /\ db.ent["card"].st = "none"
       [] op = "resolve" -> run.started /\ db.ent["receipt"].st = "none"
       [] op = "answerRide" -> run.rpcUp /\ db.ent["receipt"].st = "none"
       [] op = "answerNotNow" -> run.rpcUp /\ db.ent["notNow"].st = "none"
  /\ run' = [run EXCEPT !.cw = "waitHold", !.cwOp = op]
  /\ UNCHANGED <<db, bad, saw>>

\* write(): while (holds > 0) await resumed; then work() and writing.add() in one step.
CardWriteEnters ==
  /\ run.cw = "waitHold"
  /\ (PauseHoldsCardWrites => run.cardHolds = 0)
  /\ run' = [run EXCEPT !.cw = "checkMove"]
  /\ UNCHANGED <<db, bad, saw>>

\* writeOnceMoved: isMigrated(await migrationState()) ? work() : otherwise.
CardChecksMove ==
  /\ run.cw = "checkMove"
  /\ LET gated == CASE run.cwOp = "post" -> CardPostWaitsForMove
                      [] run.cwOp = "resolve" -> CardResolveWaitsForMove
                      [] OTHER -> CardAnswerWaitsForMove
         refused == gated /\ db.migration # "done"
     IN /\ run' = [run EXCEPT !.cw = IF refused THEN "idle"
                                     ELSE IF run.cwOp \in {"resolve", "answerRide"}
                                       THEN "checkCard" ELSE "insert"]
        /\ saw' = [saw EXCEPT !.refusedCardBeforeMove = @ \/ refused]
  /\ UNCHANGED <<db, bad>>

\* resolve(): if (await readCardEntry(cardId)) === undefined return;
\* answer(ride-as-planned): entry === undefined -> unknown-card.
CardChecksPosted ==
  /\ run.cw = "checkCard"
  /\ run' = [run EXCEPT !.cw = IF ~ResolveNeedsPostedCard \/ db.ent["card"].st = "present"
                                 THEN "insert" ELSE "idle"]
  /\ UNCHANGED <<db, bad, saw>>

\* appendCardRecord -> insert(..., { ifAbsent: true }): one transaction.
CardInserts ==
  /\ run.cw = "insert"
  /\ LET id == CASE run.cwOp = "post" -> "card"
                 [] run.cwOp = "answerNotNow" -> "notNow"
                 [] OTHER -> "receipt"
         writes == db.ent[id].st # "present" /\ db.nextSeq <= MaxSeq
     IN /\ db' = IF writes
                   THEN [db EXCEPT !.ent[id] = [st |-> "present", seq |-> db.nextSeq,
                                                day |-> db.now],
                                   !.nextSeq = @ + 1,
                                   !.ctx = IF @ = "none" THEN "card" ELSE @]
                   ELSE db
        /\ bad' = [bad EXCEPT
                     !.cardInitBeforeMove = @ \/ (writes /\ db.ctx = "none"
                                                         /\ db.migration # "done"),
                     !.cardWriteWhileErasing = @ \/ (writes /\ Unfinished)]
        /\ saw' = [saw EXCEPT !.cardWriteAfterErasure =
                                @ \/ (writes /\ db.erasure.exists /\ ~Unfinished)]
  /\ run' = [run EXCEPT !.cw = "idle"]

----------------------------------------------------------------------------
(* Background compaction: ConversationCompactionScheduler.fire -> runCompactionJob. *)

CompactionFires ==
  /\ run.up \in {"starting", "up"}
  /\ run.comp = "idle"
  /\ run.compStops = 0
  /\ \E i \in Ids : db.ent[i].st = "present"
  /\ run' = [run EXCEPT !.comp = "flushing", !.compAborted = FALSE]
  /\ UNCHANGED <<db, bad, saw>>

\* The flush's memory writes (they can land after the abort signal).
CompactionFlushes ==
  /\ run.comp = "flushing"
  /\ run' = [run EXCEPT !.comp = "committing"]
  /\ bad' = [bad EXCEPT !.compactionWhileErasing = @ \/ \E i \in Ids : Covered(i)]
  /\ UNCHANGED <<db, saw>>

\* commitEpisode: no abort check after the summary returns.
CompactionCommits ==
  /\ run.comp = "committing"
  /\ run' = [run EXCEPT !.comp = "idle", !.compAborted = FALSE]
  /\ bad' = [bad EXCEPT !.compactionWhileErasing = @ \/ \E i \in Ids : Covered(i)]
  /\ UNCHANGED <<db, saw>>

CompactionStopsOnAbort ==
  /\ run.comp \in {"flushing", "committing"}
  /\ run.compAborted
  /\ run' = [run EXCEPT !.comp = "idle", !.compAborted = FALSE]
  /\ UNCHANGED <<db, bad, saw>>

----------------------------------------------------------------------------

Next ==
  \/ DayPasses
  \/ Restart
  \/ StartupMoveBegins
  \/ TryAgain
  \/ ImportTakesLock
  \/ ImportWritersSettled
  \/ ImportErasesFiles
  \/ ImportCommitsErase
  \/ ImportEraseThrows
  \/ ImportMoves
  \/ ImportReleases
  \/ \E scope \in {"everything", "narrow"} : DeleteRequested(scope)
  \/ DeleteTakesLock
  \/ DeleteRecordsErasure
  \/ DeleteErasesFiles
  \/ DeleteEraseThrows
  \/ DeleteCommitsErase
  \/ TurnStarts
  \/ TurnTakesLock
  \/ TurnCommits
  \/ \E op \in CardOps : CardWriteAsked(op)
  \/ CardWriteEnters
  \/ CardChecksMove
  \/ CardChecksPosted
  \/ CardInserts
  \/ CompactionFires
  \/ CompactionFlushes
  \/ CompactionCommits
  \/ CompactionStopsOnAbort

Spec == Init /\ [][Next]_vars

----------------------------------------------------------------------------
(* Rules *)

\* (1) No card write or receipt writes coach_context_state before the move finishes.
CardsNeverStartContextBeforeMove == ~bad.cardInitBeforeMove

\* (1, startup) No live turn writes coach_context_state before the first move attempt.
LiveTurnsWaitForStartupMove == ~bad.liveInitBeforeMove

\* (2) An unfinished erasure finishes before any import.
ErasureFinishesBeforeImport == ~bad.importWhileErasing

\* (2) An unfinished erasure finishes before any card write.
ErasureFinishesBeforeCardWrite == ~bad.cardWriteWhileErasing

\* (3) Delete history never leaves a receipt whose card is gone.
NoOrphanReceipt == db.ent["receipt"].st = "present" => db.ent["card"].st = "present"

\* (3) Compaction never flushes or summarizes entries an unfinished erasure covers.
CompactionPausedWhileErasing == ~bad.compactionWhileErasing

\* (3) An erasure never deletes an entry written after it was recorded.
ErasureKeepsLaterEntries == ~bad.erasedLaterEntry

(* Witnesses: each must be violated, or its rule may be vacuous. *)
WitnessCardRefusedBeforeMove == ~saw.refusedCardBeforeMove
WitnessLiveTurnAfterFailedMove == ~saw.liveInitAfterFailedMove
WitnessErasureFinishedBeforeImport == ~saw.finishedErasureBeforeImport
WitnessCardWriteAfterErasure == ~saw.cardWriteAfterErasure
WitnessCardErasedWithReceipt == ~saw.erasedCardWithReceipt
WitnessDeleteDuringCompaction == ~saw.deleteDuringCompaction
WitnessLaterEntryKept == ~saw.keptLaterEntry

=============================================================================
