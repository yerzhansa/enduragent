---------------------------- MODULE FlushWatermark ----------------------------
(*
 * ADR-0093 memory flush watermark (coach_context_state.flushed_through_seq):
 * the background compaction job's memory flush, interleaved with a live turn
 * that aborts it, provider errors, the daily maintenance budget, Delete
 * history, and daemon restarts at any step.
 *
 * One step is the synchronous code between two awaits. A memory write is the
 * memory_write or ledger_append tool inside runMemoryFlush; the flush can make
 * more model calls after its first write.
 *
 * Every episode ends a part of the chat. A part whose flush has to wait stays
 * above the watermark when its episode is committed, so a later job can find
 * several parts. It flushes them one after another, the oldest first, and its
 * summary then takes from the same maintenance calls.
 *
 * A job that fails or is aborted leaves its stretch (the entries after the
 * newest episode) to a later job. The scheduler remembers for which stretch an
 * older part was flushed today, so that the later job leaves the summary its
 * calls too. Without an older part a later job asks only for its own flush.
 *
 * Mirrors:
 *   packages/engine/src/agent/compaction-job.ts
 *     runCompactionJob, flushEachPart, flushThrough, chargedFlush, summarizeRange
 *   packages/engine/src/agent/episode-summary.ts
 *     summarizeEpisode (EPISODE_SUMMARY_MAX_CALLS)
 *   packages/engine/src/agent/memory-flush.ts
 *     runMemoryFlush (onWrite inside the write tools)
 *   packages/engine/src/agent/compaction-scheduler.ts
 *     turnStarted (abort), fire (no job while a turn runs), run
 *     (hasSavedOlderPart, rememberOlderPart), callsToday (a new day), attach
 *     (a new coach)
 *   packages/engine/src/agent/coach-agent.ts
 *     flushHandled = conversation !== undefined (no in-RAM flush for the desktop)
 *   packages/engine/src/agent/chat-memory-flusher.ts
 *     ChatMemoryFlusher (the in-RAM flusher the desktop must not use)
 *   packages/coach/src/coach-timeline/conversation-router.ts
 *     loadUnflushedResetArchive returns null for "desktop"
 *   packages/coach/src/coach-timeline/context-port.ts
 *     read, readFlushWindow, advanceFlushWatermark
 *   packages/coach/src/coach-timeline/import-plan.ts
 *     flushedThroughIndex (the flush-pending segment)
 *   packages/kernel/src/coach-timeline/repository.ts
 *     advanceFlushWatermark (only forward), erase (raises the watermark),
 *     readLegacyFlushedThroughSeq (the legacy-flushed filter's anchor)
 *
 * Variables are records: db survives a restart, run does not, bad has one flag
 * per rule, saw one flag per witness.
 *
 * Three starting timelines, all from the move into SQLite:
 *   "firstTry": the move worked at the first start. seq 1 is the old segment
 *     whose reset flush never ran (.flush-pending), seq 2 its legacy boundary,
 *     seq 3 the current segment (model_json, origin). The watermark is 0.
 *   "retryAfterLive": the move failed, a live turn was written (seq 1, origin),
 *     then Try again appended the legacy history after it without model lines:
 *     seq 2 an old segment the legacy chat flushed, seq 3 its boundary, seq 4
 *     the legacy current segment, which no flush has seen. The watermark is 0.
 *   "retryAfterInterrupted": the same, but the live turn at seq 1 was stopped
 *     before any reply, so it has no model_json. Delete history then moves
 *     origin_seq past every legacy boundary, while a flush still reads seq 1.
 * Migrated entries are older than every live entry, so an older-than Delete
 * history that erases a live entry also erases all migrated history. A clock
 * set backwards, or legacy turns the old app wrote after a downgrade, would
 * break that; the model does not cover it.
 * Live turns append model entries, or interrupted entries with no model text,
 * after these.
 *)
EXTENDS Naturals, FiniteSets

CONSTANTS
  FailedFlushAfterWriteAdvancesWatermark,  \* Holding guard (TRUE in current code)
  FlushFailureWithoutWriteKeepsWatermark,  \* Holding guard (TRUE in current code)
  ExhaustedBudgetKeepsWatermark,           \* Holding guard (TRUE in current code)
  SaveWithTooFewCallsWaits,                \* Holding guard (TRUE in current code)
  FlushWindowStartsAtWatermark,            \* Holding guard (TRUE in current code)
  EachPartHasItsOwnFlush,                  \* Holding guard (TRUE in current code)
  OldestPartFlushesFirst,                  \* Holding guard (TRUE in current code)
  FirstWriteMovesWatermarkToPartEnd,       \* Holding guard (TRUE in current code)
  StoppedPartHoldsNewerParts,              \* Holding guard (TRUE in current code)
  FurtherFlushKeepsSummaryCalls,           \* Holding guard (TRUE in current code)
  LaterJobKeepsSummaryCalls,               \* Holding guard (TRUE in current code)
  BrokenOffFlushIsRemembered,              \* Holding guard (TRUE in current code)
  OnlyOlderPartsAreRemembered,             \* Holding guard (TRUE in current code)
  OlderPartMemoryNamesItsStretch,          \* Holding guard (TRUE in current code)
  NewDayForgetsOlderPart,                  \* Holding guard (TRUE in current code)
  NewCoachForgetsOlderPart,                \* Holding guard (TRUE in current code)
  FlushWindowSkipsLegacyFlushed,           \* Holding guard (TRUE in current code)
  DesktopTurnsSkipInRamFlusher,            \* Holding guard (TRUE in current code)
  WatermarkMovesAtFirstWrite,              \* Fixed TL-3 guard (TRUE in current code)
  EraseKeepsUnflushedWindow,               \* Fixed TL-4 guard (TRUE in current code)
  LegacyFlushedAnchoredOnLiveEntry         \* Fixed TL-4 guard (TRUE in current code)

MaxSeq == 6
Seqs == 1..MaxSeq
MaxTurns == 2
MaxRestarts == 1
MaxTime == MaxSeq + 5

\* Entry kinds. "pending", "legacyDone" and "migratedCur" are migrated entries
\* with model_json = NULL; "model" has model_json; "liveNoModel" is a live
\* interrupted turn with no reply: model_json = NULL, but a flush reads its
\* athlete text.
Kinds == {"none", "pending", "legacyDone", "boundary", "migratedCur", "model", "liveNoModel",
          "erased"}
NeedsFlush == {"pending", "migratedCur", "model", "liveNoModel"}

\* Maintenance model calls left today, in units. A whole flush (FLUSH_MAX_STEPS,
\* 5 calls) is two units, a whole summary (EPISODE_SUMMARY_MAX_CALLS, 2 calls) is
\* one, and a day (12 calls) is two whole flushes and one summary.
FlushCalls == 2
SummaryCalls == 1
CallsADay == 5
CallsLeft == 0..CallsADay

Max(a, b) == IF a >= b THEN a ELSE b
Min(a, b) == IF a <= b THEN a ELSE b
MaxOf(S) == CHOOSE x \in S : \A y \in S : y <= x
MinOf(S) == CHOOSE x \in S : \A y \in S : x <= y

VARIABLES db, run, bad, saw

vars == <<db, run, bad, saw>>

FreshRun == [
  job |-> "idle",      \* "idle" | "choosing" | "flushing" | "wrote" | "summarizing"
  lo |-> 0,            \* the flush window is (lo, end], and lo moves from part to part
  end |-> 0,
  cut |-> 0,           \* the end of the newest part, which this job summarizes
  flushes |-> 0,       \* flushes this job has started
  keeps |-> FALSE,     \* this job's first flush leaves the summary its calls
  later |-> FALSE,     \* an earlier job flushed an older part for this stretch today
  saved |-> 0,         \* what the scheduler remembers: a stretch, or 0
  caught |-> 0,        \* the stretch for which an older part really was flushed today
  short |-> FALSE,     \* the flush started with too few calls for all its steps
  aborted |-> FALSE,
  turn |-> "idle",     \* "idle" | "running"
  ramFlushed |-> FALSE]

Entry(kind, migrated, time) == [kind |-> kind, migrated |-> migrated, time |-> time]
Empty == Entry("none", FALSE, 0)

FirstTry ==
  [s \in Seqs |-> CASE s = 1 -> Entry("pending", TRUE, 1)
                    [] s = 2 -> Entry("boundary", TRUE, 2)
                    [] s = 3 -> Entry("model", TRUE, 3)
                    [] OTHER -> Empty]

RetryAfterLive ==
  [s \in Seqs |-> CASE s = 1 -> Entry("model", FALSE, 4)
                    [] s = 2 -> Entry("legacyDone", TRUE, 1)
                    [] s = 3 -> Entry("boundary", TRUE, 2)
                    [] s = 4 -> Entry("migratedCur", TRUE, 3)
                    [] OTHER -> Empty]

RetryAfterInterrupted == [RetryAfterLive EXCEPT ![1] = Entry("liveNoModel", FALSE, 4)]

\* Memory state of each entry: how flushes took it to memory.
\*   wrote: "no"
\*        | "yes"  a flush wrote memory for it, and nothing lost that fact
\*        | "lost" a flush wrote memory for it, then the daemon died before the
\*                 watermark passed it, so the timeline cannot tell
\*   seen:  a flush that could make all its steps has read it and finished or
\*          written (so the watermark may pass it)
Mem(wrote, seen) == [wrote |-> wrote, seen |-> seen]

TypeOK ==
  /\ \A s \in Seqs : /\ db.ent[s].kind \in Kinds
                     /\ db.ent[s].migrated \in BOOLEAN
                     /\ db.ent[s].time \in 0..MaxTime
                     /\ db.mem[s].wrote \in {"no", "yes", "lost"}
                     /\ db.mem[s].seen \in BOOLEAN
  /\ db.top \in 0..MaxSeq
  /\ db.origin \in 1..(MaxSeq + 1)
  /\ db.flushed \in 0..MaxSeq
  /\ db.ends \subseteq Seqs
  /\ db.budget \in CallsLeft
  /\ db.turns \in 0..MaxTurns
  /\ db.restarts \in 0..MaxRestarts
  /\ db.deletes \in 0..1
  /\ run.job \in {"idle", "choosing", "flushing", "wrote", "summarizing"}
  /\ run.lo \in 0..MaxSeq
  /\ run.end \in 0..MaxSeq
  /\ run.cut \in 0..MaxSeq
  /\ run.flushes \in 0..MaxSeq
  /\ run.keeps \in BOOLEAN
  /\ run.later \in BOOLEAN
  /\ run.saved \in 0..(MaxSeq + 1)
  /\ run.caught \in 0..(MaxSeq + 1)
  /\ run.short \in BOOLEAN
  /\ run.aborted \in BOOLEAN
  /\ run.turn \in {"idle", "running"}
  /\ run.ramFlushed \in BOOLEAN

----------------------------------------------------------------------------

\* context-port read(): afterSeq = max(originSeq - 1, newest episode lastSeq).
EpisodeLast == MaxOf(db.ends \cup {0})
TailStart == Max(db.origin - 1, EpisodeLast)

\* chooseCompactionRange(): the firstSeq of the next episode. It names the
\* stretch that one or more jobs shorten. seq is never used again, so a stored
\* episode, or a Delete history that takes the whole stretch, moves it.
Stretch == TailStart + 1

Live(s) == ~db.ent[s].migrated /\ db.ent[s].kind \notin {"none", "erased"}

\* readLegacyFlushedThroughSeq(): the newest migrated legacy-boundary above the
\* first live entry, which only a Try again after live turns writes. The old
\* anchor was the newest legacy-boundary at or after origin_seq, which Delete
\* history moves.
LegacyFlushedThrough ==
  LET bs == {s \in Seqs : /\ db.ent[s].kind = "boundary"
                          /\ IF LegacyFlushedAnchoredOnLiveEntry
                               THEN \E l \in Seqs : l < s /\ Live(l)
                               ELSE s >= db.origin}
  IN IF bs = {} THEN 0 ELSE MaxOf(bs)

\* readFlushWindow(afterSeq, throughSeq) -> flushMessages: entries that give messages.
InWindow(s, lo, cut) ==
  /\ lo < s
  /\ s <= cut
  /\ db.ent[s].kind \in {"pending", "legacyDone", "migratedCur", "model", "liveNoModel"}
  /\ (~db.ent[s].migrated \/ s > LegacyFlushedThrough \/ ~FlushWindowSkipsLegacyFlushed)

Window(lo, cut) == {s \in Seqs : InWindow(s, lo, cut)}

\* The end of the part that holds entry s, as far as the episodes still show it.
\* Delete history drops them, and the parts before it are then one.
PartEnd(s, cut) == MinOf({e \in db.ends \cup {cut} : e >= s})
SeveralParts(win, cut) == \E a, b \in win : PartEnd(a, cut) # PartEnd(b, cut)

\* One flush run writes memory over the window. A short one stops at its last
\* call with facts still unsaved, so its entries stay unseen.
WriteMemory(win, short) ==
  [s \in Seqs |-> IF s \in win THEN Mem("yes", ~short \/ db.mem[s].seen) ELSE db.mem[s]]
DoubleWithin(win) == \E s \in win : db.mem[s].wrote = "yes"
DoubleAcross(win) == \E s \in win : db.mem[s].wrote = "lost"

\* A flush that returned without writing has still read the window.
ReadMemory(win) ==
  [s \in Seqs |-> IF s \in win THEN [db.mem[s] EXCEPT !.seen = TRUE] ELSE db.mem[s]]

----------------------------------------------------------------------------

Init ==
  /\ \E start \in {FirstTry, RetryAfterLive, RetryAfterInterrupted}, left \in CallsLeft :
       db = [ent |-> start,
             mem |-> [s \in Seqs |-> IF start[s].kind = "legacyDone"
                                       THEN Mem("yes", TRUE) ELSE Mem("no", FALSE)],
             top |-> IF start = FirstTry THEN 3 ELSE 4,
             origin |-> IF start = FirstTry THEN 3 ELSE 1,
             flushed |-> 0,
             ends |-> {},
             budget |-> left,
             turns |-> 0,
             restarts |-> 0,
             deletes |-> 0]
  /\ run = FreshRun
  /\ bad = [doubleWithinRun |-> FALSE, doubleAcrossRestart |-> FALSE,
            sharedFlush |-> FALSE, heldBack |-> FALSE]
  /\ saw = [flushedPendingSegment |-> FALSE,
            flushedAfterRestart |-> FALSE,
            skippedLegacyFlushed |-> FALSE,
            flushedSecondPart |-> FALSE]

\* The scheduler remembers an older part, or one really was flushed today.
OlderPartToForget == run.saved # 0 \/ run.caught # 0

\* A new day starts, and all 12 maintenance calls are back. callsToday() replaces
\* the record of the day, and with it what the scheduler remembers.
NewDay ==
  /\ db.budget # CallsADay \/ OlderPartToForget
  /\ db' = [db EXCEPT !.budget = CallsADay]
  /\ run' = [run EXCEPT !.saved = IF NewDayForgetsOlderPart THEN 0 ELSE @, !.caught = 0]
  /\ UNCHANGED <<bad, saw>>

\* The athlete changes the coach or the AI: attach() gets a new runner. A job
\* that runs goes on with the old one.
CoachChanges ==
  /\ OlderPartToForget
  /\ run' = [run EXCEPT !.saved = IF NewCoachForgetsOlderPart THEN 0 ELSE @, !.caught = 0]
  /\ UNCHANGED <<db, bad, saw>>

\* The daemon dies at any step; only db survives. A write that neither the
\* watermark nor, for a migrated entry, the legacy chat's boundary covers is now
\* unknown to the timeline.
Restart ==
  /\ db.restarts < MaxRestarts
  /\ db' = [db EXCEPT !.restarts = @ + 1,
                      !.mem = [s \in Seqs |-> IF @[s].wrote = "yes"
                                                /\ s > db.flushed
                                                /\ (~db.ent[s].migrated \/ s > LegacyFlushedThrough)
                                                THEN [@[s] EXCEPT !.wrote = "lost"]
                                                ELSE @[s]]]
  /\ run' = FreshRun
  /\ UNCHANGED <<bad, saw>>

----------------------------------------------------------------------------
(* runCompactionJob *)

JobStops == [FreshRun EXCEPT !.turn = run.turn, !.ramFlushed = run.ramFlushed,
                             !.saved = run.saved, !.caught = run.caught]

\* flushEachPart after a part whose flush is done, or that had no messages: the
\* job stops if the signal was aborted meanwhile, else the next part starts.
AfterPart(end) ==
  IF run.aborted THEN JobStops
  ELSE [run EXCEPT !.job = IF end >= run.cut THEN "summarizing" ELSE "choosing",
                   !.lo = end, !.end = end, !.short = FALSE]

\* flushEachPart after a part that has to wait or whose flush failed.
AfterStoppedPart(end) ==
  IF run.aborted THEN JobStops
  ELSE IF StoppedPartHoldsNewerParts THEN [run EXCEPT !.job = "summarizing"]
  ELSE AfterPart(end)

\* flushEachPart after a flush that moved the watermark past its part, also one
\* that broke off after its first write: rememberOlderPart, when the part ends
\* before the stretch of this job. known: the code sees that this flush saved.
Remembering(next, savedPart, known) ==
  LET older == run.end < Stretch
  IN [next EXCEPT !.saved = IF savedPart /\ known /\ (older \/ ~OnlyOlderPartsAreRemembered)
                              THEN Stretch ELSE @,
                  !.caught = IF savedPart /\ older THEN Stretch ELSE @]

\* hasSavedOlderPart(range.firstSeq).
HasSavedOlderPart ==
  IF OlderPartMemoryNamesItsStretch THEN run.saved = Stretch ELSE run.saved # 0

\* read(); tailBudget(); chooseCompactionRange(). flushEachPart then asks once
\* what the scheduler remembers for this stretch.
JobStarts ==
  /\ run.job = "idle"
  /\ run.turn = "idle"
  /\ \E cut \in Seqs :
       /\ db.ent[cut].kind = "model"
       /\ cut > TailStart
       /\ LET lo == IF FlushWindowStartsAtWatermark THEN db.flushed ELSE TailStart
          IN run' = [JobStops EXCEPT !.job = IF lo >= cut THEN "summarizing" ELSE "choosing",
                                     !.lo = lo, !.end = lo, !.cut = cut,
                                     !.keeps = LaterJobKeepsSummaryCalls /\ HasSavedOlderPart,
                                     !.later = (run.caught = Stretch)]
  /\ UNCHANGED <<db, bad, saw>>

\* flushThrough() for the next part: readFlushWindow, then advance at once (empty
\* window), wait for a new day (not enough calls left), or flush. A first flush
\* needs the calls for every step. A further one, and the first one of a job that
\* follows a flush of an older part, also need those of the summary.
PartStarts ==
  /\ run.job = "choosing"
  /\ LET borders == {e \in db.ends : run.lo < e /\ e < run.cut}
         end == IF EachPartHasItsOwnFlush /\ OldestPartFlushesFirst
                  THEN MinOf(borders \cup {run.cut}) ELSE run.cut
         lo == IF EachPartHasItsOwnFlush /\ ~OldestPartFlushesFirst
                 THEN MaxOf(borders \cup {run.lo}) ELSE run.lo
         needed == FlushCalls + IF run.keeps \/ (run.flushes > 0 /\ FurtherFlushKeepsSummaryCalls)
                                  THEN SummaryCalls ELSE 0
     IN IF Window(lo, end) = {}
          THEN /\ db' = [db EXCEPT !.flushed = Max(@, end)]
               /\ run' = AfterPart(end)
               /\ UNCHANGED bad
        ELSE IF db.budget = 0 \/ (db.budget < needed /\ SaveWithTooFewCallsWaits)
          THEN /\ db' = IF ExhaustedBudgetKeepsWatermark THEN db
                        ELSE [db EXCEPT !.flushed = Max(@, end)]
               /\ run' = AfterStoppedPart(end)
               /\ bad' = [bad EXCEPT !.heldBack = @ \/ (/\ db.budget >= FlushCalls
                                                        /\ run.flushes = 0
                                                        /\ ~run.later)]
        ELSE /\ run' = [run EXCEPT !.job = "flushing", !.lo = lo, !.end = end,
                                   !.flushes = @ + 1,
                                   !.short = (db.budget < FlushCalls)]
             /\ UNCHANGED <<db, bad>>
  /\ UNCHANGED saw

\* The first memory_write or ledger_append of this flush.
FlushWrites ==
  /\ run.job = "flushing"
  /\ LET win == Window(run.lo, run.end)
     IN /\ db' = [db EXCEPT !.mem = WriteMemory(win, run.short),
                            !.flushed = IF ~WatermarkMovesAtFirstWrite THEN @
                                        ELSE IF FirstWriteMovesWatermarkToPartEnd
                                          THEN Max(@, run.end) ELSE Max(@, run.cut)]
        /\ bad' = [bad EXCEPT !.doubleWithinRun = @ \/ DoubleWithin(win),
                              !.doubleAcrossRestart = @ \/ DoubleAcross(win),
                              !.sharedFlush = @ \/ SeveralParts(win, run.cut)]
        /\ saw' = [saw EXCEPT
                     !.flushedPendingSegment = @ \/ \E s \in win : db.ent[s].kind = "pending",
                     !.flushedAfterRestart = @ \/ db.restarts > 0,
                     !.skippedLegacyFlushed = @ \/ \E s \in Seqs :
                                                   /\ run.lo < s /\ s <= run.end
                                                   /\ db.ent[s].kind = "legacyDone"
                                                   /\ s \notin win,
                     !.flushedSecondPart = @ \/ run.flushes > 1]
  /\ run' = [run EXCEPT !.job = "wrote"]

\* chargedFlush: a flush takes the calls it made from the day, at most a whole flush.
AfterFlushCalls(used) == db.budget - Min(used, db.budget)

\* runMemoryFlush returns, and flushThrough advances the watermark to the end of
\* the part.
FlushReturns ==
  /\ run.job \in {"flushing", "wrote"}
  /\ LET win == Window(run.lo, run.end)
     IN /\ \E used \in 0..FlushCalls :
             db' = [db EXCEPT !.flushed = Max(@, run.end),
                              !.budget = AfterFlushCalls(used),
                              !.mem = IF run.job = "wrote" \/ run.short
                                        THEN @ ELSE ReadMemory(win)]
        /\ bad' = [bad EXCEPT !.sharedFlush = @ \/ SeveralParts(win, run.cut)]
  /\ run' = Remembering(AfterPart(run.end), TRUE, TRUE)
  /\ UNCHANGED saw

\* runMemoryFlush throws: a provider error, or the abort from a new athlete
\* message. catch: if (wrote) advance, and the part counts as saved. No newer
\* part is flushed in this job.
FlushThrows ==
  /\ run.job \in {"flushing", "wrote"}
  /\ LET advance == IF run.job = "wrote"
                      THEN FailedFlushAfterWriteAdvancesWatermark
                      ELSE ~FlushFailureWithoutWriteKeepsWatermark
     IN \E used \in 0..FlushCalls :
          db' = [db EXCEPT !.flushed = IF advance THEN Max(@, run.end) ELSE @,
                           !.budget = AfterFlushCalls(used)]
  /\ run' = Remembering(AfterStoppedPart(run.end), run.job = "wrote", BrokenOffFlushIsRemembered)
  /\ UNCHANGED <<bad, saw>>

\* summarizeRange and commitEpisode, or the summary fails, is aborted or is stale.
JobEnds ==
  /\ run.job = "summarizing"
  /\ \E used \in 0..Min(SummaryCalls, db.budget), committed \in BOOLEAN :
       /\ committed => ~run.aborted
       /\ db' = [db EXCEPT !.budget = @ - used,
                           !.ends = IF committed THEN @ \cup {run.cut} ELSE @]
  /\ run' = JobStops
  /\ UNCHANGED <<bad, saw>>

----------------------------------------------------------------------------
(* A live turn: compaction.turnStarted() aborts the job; no job fires meanwhile. *)

TurnStarts ==
  /\ run.turn = "idle"
  /\ db.turns < MaxTurns
  /\ db.top < MaxSeq
  /\ run' = [run EXCEPT !.turn = "running", !.aborted = @ \/ run.job # "idle"]
  /\ UNCHANGED <<db, bad, saw>>

\* coach-agent soft-threshold flush through ChatMemoryFlusher (never for the
\* desktop while flushHandled starts true): it flushes the loaded history and
\* leaves flushed_through_seq alone.
TurnFlushesInRam ==
  /\ run.turn = "running"
  /\ ~DesktopTurnsSkipInRamFlusher
  /\ ~run.ramFlushed
  /\ LET win == {s \in Seqs : s > TailStart /\ db.ent[s].kind = "model"}
     IN /\ win # {}
        /\ db' = [db EXCEPT !.mem = WriteMemory(win, FALSE)]
        /\ bad' = [bad EXCEPT !.doubleWithinRun = @ \/ DoubleWithin(win),
                              !.doubleAcrossRestart = @ \/ DoubleAcross(win)]
  /\ run' = [run EXCEPT !.ramFlushed = TRUE]
  /\ UNCHANGED saw

\* The turn commits its entry; a turn stopped before any reply has no model text.
TurnCommits ==
  /\ run.turn = "running"
  /\ \E kind \in {"model", "liveNoModel"} :
       db' = [db EXCEPT !.ent[db.top + 1] = Entry(kind, FALSE, 5 + db.top),
                        !.top = @ + 1,
                        !.turns = @ + 1]
  /\ run' = [run EXCEPT !.turn = "idle"]
  /\ UNCHANGED <<bad, saw>>

----------------------------------------------------------------------------
(* Delete history: waits for the job to settle, then repository.erase. *)

DeleteHistory ==
  /\ db.deletes = 0
  /\ run.job = "idle"
  /\ run.turn = "idle"
  /\ \E cutTime \in 0..(MaxTime + 1) :
       LET gone == {s \in Seqs : db.ent[s].kind \notin {"none", "erased"}
                                 /\ db.ent[s].time < cutTime}
           ent2 == [s \in Seqs |-> IF s \in gone THEN [db.ent[s] EXCEPT !.kind = "erased"]
                                   ELSE db.ent[s]]
           models == {s \in Seqs : s >= db.origin /\ ent2[s].kind = "model"}
           origin2 == IF models = {} THEN Max(db.origin, db.top + 1) ELSE MinOf(models)
           \* erase counts every kept turn, also one the legacy chat flushed.
           kept == {s \in Seqs : db.flushed < s /\ s < origin2
                                 /\ ent2[s].kind \in NeedsFlush \cup {"legacyDone"}}
           raised == IF EraseKeepsUnflushedWindow /\ kept # {}
                       THEN MinOf(kept) - 1
                       ELSE origin2 - 1
       IN db' = [db EXCEPT !.ent = ent2,
                           !.origin = origin2,
                           !.flushed = Max(@, raised),
                           !.ends = IF \E s \in gone : s <= EpisodeLast THEN {} ELSE @,
                           !.deletes = 1]
  /\ UNCHANGED <<run, bad, saw>>

----------------------------------------------------------------------------

Next ==
  \/ NewDay
  \/ CoachChanges
  \/ Restart
  \/ JobStarts
  \/ PartStarts
  \/ FlushWrites
  \/ FlushReturns
  \/ FlushThrows
  \/ JobEnds
  \/ TurnStarts
  \/ TurnFlushesInRam
  \/ TurnCommits
  \/ DeleteHistory

Spec == Init /\ [][Next]_vars

----------------------------------------------------------------------------
(* Rules *)

\* (4) Within one daemon run, no entry is written to memory by two flushes.
NoDoubleFlush == ~bad.doubleWithinRun

\* (4) A restart never makes a flush write memory again for entries a flush already wrote for.
NoDoubleFlushAcrossRestart == ~bad.doubleAcrossRestart

\* (4) The watermark never passes an entry that still needs a flush and no flush has read.
NoSkippedTurn ==
  \A s \in Seqs : (s <= db.flushed /\ db.ent[s].kind \in NeedsFlush) => db.mem[s].seen

\* No flush reads two parts whose border an episode still shows.
NoFlushSharedByParts == ~bad.sharedFlush

\* A job that flushed after an older part of the same stretch was flushed, by this
\* job or by an earlier one of the same day, coach and daemon run, still has every
\* call its summary can use.
FlushedAfterAnOlderPart == run.flushes > 1 \/ (run.flushes > 0 /\ run.later)
SummaryKeepsItsCalls ==
  (run.job = "summarizing" /\ FlushedAfterAnOlderPart) => db.budget >= SummaryCalls

\* The first flush of a job waits with calls for all its steps left only when an
\* earlier job flushed an older part of the same stretch today.
NoFlushHeldBackWithoutCatchUp == ~bad.heldBack

(* Witnesses: each must be violated, or its rule may be vacuous. *)
WitnessLegacyFlushedSkipped == ~saw.skippedLegacyFlushed
WitnessFlushAfterRestart == ~saw.flushedAfterRestart
WitnessPendingSegmentFlushed == ~saw.flushedPendingSegment
WitnessSecondPartFlushed == ~saw.flushedSecondPart
WitnessSummaryAfterCatchUpInAnEarlierJob ==
  ~(run.job = "summarizing" /\ run.flushes = 1 /\ run.later)
WitnessFirstFlushWaitsAfterCatchUp ==
  ~(run.job = "choosing" /\ run.flushes = 0 /\ run.keeps /\ db.budget = FlushCalls)

=============================================================================
