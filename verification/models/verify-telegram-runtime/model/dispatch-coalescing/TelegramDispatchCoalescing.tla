---- MODULE TelegramDispatchCoalescing ----
EXTENDS Naturals

\* Telegram chatBuffers coalescing, buf.scope drain tracking, slash-command
\* flush vs TelegramUpdateOffsetStore middleware ordering, inline /start &
\* /sync blocking, wc:/cg: callback error notification & double-tap guard,
\* and within-epoch update-offset replay prevention.
\*
\* Code anchors (sync commit 161fde5cb):
\*   - packages/core/src/channels/telegram.ts:
\*       dispatch, flushSnapshotBuffers, waitForSnapshot, captureDrain,
\*       flushBufferedChat, bufferChatMessage, middleware registration order,
\*       bot.command("start"), bot.command("sync"),
\*       bot.on("callback_query:data") (lang:, wc:, cg:)
\*   - packages/core/src/channels/telegram-command-usage.ts: dispatchNewUpdates
\*   - packages/core/src/channels/telegram-update-offsets.ts:
\*       TelegramUpdateOffsetStore (shouldDispatch, recordSelfUpdate)

CONSTANTS
  FlushRunsInBufferScope,      \* telegram.ts: flushBufferedChat runs runTurn inside ledger.runInScope(buf.scope, ...)
  OffsetsRunBeforeSlashFlush,  \* telegram.ts: dispatchNewUpdates(offsets) registered before slash-command flushBufferedChat
  StartAndSyncDispatchAsync,   \* telegram.ts: /start and /sync offload slow work via dispatch() instead of blocking handleUpdates
  WcCallbackCatchesAndNotifies,\* telegram.ts: wc: dispatch catches errors and replies to the athlete
  CgCallbackCatchesAndNotifies,\* telegram.ts: cg: dispatch catches errors and replies to the athlete
  WcCallbackGuardsDoubleTap,   \* telegram.ts: wc: removes keyboard / guards double-tap before slow approvals.resolve
  OffsetsBlockReplayInEpoch    \* telegram-update-offsets.ts: shouldDispatch rejects update_id <= lastUpdateId within 7-day epoch

VARIABLES
  genStage,          \* "gen1-open" | "gen1-sealed" | "gen2-open"
  bufState,          \* "empty" | "buffered"
  bufGen,            \* 0 | 1 | 2: generation captured in ChatBuffer.scope
  turnGen1,          \* BOOLEAN: a turn is tracked in generation 1's work set
  turnGen2,          \* BOOLEAN: a turn is tracked in generation 2's work set
  gen1TurnRunning,   \* BOOLEAN: a turn flushed from a gen-1 buffer is still executing
  drainState,        \* "idle" | "waiting" | "resolved" (captureDrain snapshot of sealed gen 1)
  lastUpdateId,      \* 0 | 1 | 2: TelegramUpdateOffsetStore.lastUpdateId (within 7-day epoch)
  updateLoopBlocked, \* BOOLEAN: grammY sequential handleUpdates is blocked awaiting inline /start or /sync
  cbInFlight,        \* "none" | "wc" | "cg": active callback dispatch
  wcKeyboardLive,    \* BOOLEAN: wc: inline keyboard still clickable while approvals.resolve is in flight
  lastEvent          \* observation tag of the last transition

vars == <<
  genStage, bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
  drainState, lastUpdateId, updateLoopBlocked, cbInFlight, wcKeyboardLive, lastEvent
>>

Events == {
  "init",
  "text-buffered",
  "gen1-sealed",
  "gen2-started",
  "timer-flushed",
  "drain-flushed",
  "drain-resolved",
  "gen1-turn-done",
  "gen2-turn-done",
  "fresh-slash-flushed",
  "dup-slash-dropped-cleanly",
  "dup-slash-flushed-buf",
  "dup-blocked-in-epoch",
  "replayed-in-epoch",
  "inline-cmd-started",
  "async-cmd-dispatched",
  "update-loop-stalled",
  "inline-cmd-finished",
  "wc-started",
  "wc-double-tap",
  "wc-succeeded",
  "wc-error-notified",
  "wc-silent-failure",
  "cg-started",
  "cg-succeeded",
  "cg-error-notified",
  "cg-silent-failure"
}

TypeOK ==
  /\ genStage \in {"gen1-open", "gen1-sealed", "gen2-open"}
  /\ bufState \in {"empty", "buffered"}
  /\ bufGen \in {0, 1, 2}
  /\ turnGen1 \in BOOLEAN
  /\ turnGen2 \in BOOLEAN
  /\ gen1TurnRunning \in BOOLEAN
  /\ drainState \in {"idle", "waiting", "resolved"}
  /\ lastUpdateId \in {0, 1, 2}
  /\ updateLoopBlocked \in BOOLEAN
  /\ cbInFlight \in {"none", "wc", "cg"}
  /\ wcKeyboardLive \in BOOLEAN
  /\ lastEvent \in Events

Init ==
  /\ genStage = "gen1-open"
  /\ bufState = "empty"
  /\ bufGen = 0
  /\ turnGen1 = FALSE
  /\ turnGen2 = FALSE
  /\ gen1TurnRunning = FALSE
  /\ drainState = "idle"
  /\ lastUpdateId = 0
  /\ updateLoopBlocked = FALSE
  /\ cbInFlight = "none"
  /\ wcKeyboardLive = FALSE
  /\ lastEvent = "init"

ActiveGen == IF genStage = "gen2-open" THEN 2 ELSE 1

\* Fresh text update passes dispatchNewUpdates(offsets) and enters bufferChatMessage.
BufferTextMessage ==
  /\ genStage \in {"gen1-open", "gen2-open"}
  /\ ~updateLoopBlocked
  /\ bufState = "empty"
  /\ lastUpdateId < 2
  /\ bufState' = "buffered"
  /\ bufGen' = ActiveGen
  /\ lastUpdateId' = lastUpdateId + 1
  /\ lastEvent' = "text-buffered"
  /\ UNCHANGED <<
       genStage, turnGen1, turnGen2, gen1TurnRunning,
       drainState, updateLoopBlocked, cbInFlight, wcKeyboardLive
     >>

\* stopPolling() seals generation 1 while a buffered message may still sit in chatBuffers.
SealGen1 ==
  /\ genStage = "gen1-open"
  /\ ~updateLoopBlocked
  /\ genStage' = "gen1-sealed"
  /\ lastEvent' = "gen1-sealed"
  /\ UNCHANGED <<
       bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       drainState, lastUpdateId, updateLoopBlocked, cbInFlight, wcKeyboardLive
     >>

\* Polling restarts into generation 2 (ledger.#current = gen 2) before gen-1 buffer flushed.
StartGen2 ==
  /\ genStage = "gen1-sealed"
  /\ drainState = "idle"
  /\ genStage' = "gen2-open"
  /\ lastEvent' = "gen2-started"
  /\ UNCHANGED <<
       bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       drainState, lastUpdateId, updateLoopBlocked, cbInFlight, wcKeyboardLive
     >>

\* captureDrain() captures sealed generation 1 and calls flushSnapshotBuffers -> flushBufferedChat.
\* Without ledger.runInScope(buf.scope, ...), flushBufferedChat tracks the gen-1 turn
\* on ledger.#current (gen 2 when gen 2 has started) instead of gen 1.
CaptureDrainAndFlush ==
  /\ genStage \in {"gen1-sealed", "gen2-open"}
  /\ drainState = "idle"
  /\ drainState' = "waiting"
  /\ IF bufState = "buffered" /\ bufGen = 1
     THEN
       /\ bufState' = "empty"
       /\ bufGen' = 0
       /\ gen1TurnRunning' = TRUE
       /\ IF FlushRunsInBufferScope \/ ActiveGen = 1
          THEN /\ turnGen1' = TRUE /\ UNCHANGED turnGen2
          ELSE /\ turnGen2' = TRUE /\ UNCHANGED turnGen1
     ELSE
       UNCHANGED <<bufState, bufGen, gen1TurnRunning, turnGen1, turnGen2>>
  /\ lastEvent' = "drain-flushed"
  /\ UNCHANGED <<genStage, lastUpdateId, updateLoopBlocked, cbInFlight, wcKeyboardLive>>

\* 1.5s CHAT_COALESCE_MS timer fires flushBufferedChat(chatId) outside any ALS context.
TimerFlushBuffer ==
  /\ bufState = "buffered"
  /\ bufState' = "empty"
  /\ bufGen' = 0
  /\ IF bufGen = 1
     THEN
       /\ gen1TurnRunning' = TRUE
       /\ IF FlushRunsInBufferScope \/ ActiveGen = 1
          THEN /\ turnGen1' = TRUE /\ UNCHANGED turnGen2
          ELSE /\ turnGen2' = TRUE /\ UNCHANGED turnGen1
     ELSE
       /\ turnGen2' = TRUE
       /\ UNCHANGED <<gen1TurnRunning, turnGen1>>
  /\ lastEvent' = "timer-flushed"
  /\ UNCHANGED <<genStage, drainState, lastUpdateId, updateLoopBlocked, cbInFlight, wcKeyboardLive>>

\* waitForSnapshot(snapshot) resolves once gen 1's tracked work is empty and no gen-1 buffer remains.
DrainWaitResolves ==
  /\ drainState = "waiting"
  /\ ~turnGen1
  /\ ~(bufState = "buffered" /\ bufGen = 1)
  /\ drainState' = "resolved"
  /\ lastEvent' = "drain-resolved"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       lastUpdateId, updateLoopBlocked, cbInFlight, wcKeyboardLive
     >>

\* Active turn tracked in generation 1 completes.
Gen1TurnFinishes ==
  /\ turnGen1
  /\ turnGen1' = FALSE
  /\ gen1TurnRunning' = FALSE
  /\ lastEvent' = "gen1-turn-done"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen2, drainState,
       lastUpdateId, updateLoopBlocked, cbInFlight, wcKeyboardLive
     >>

\* Active turn tracked in generation 2 completes.
Gen2TurnFinishes ==
  /\ turnGen2
  /\ turnGen2' = FALSE
  /\ gen1TurnRunning' = IF turnGen1 THEN gen1TurnRunning ELSE FALSE
  /\ lastEvent' = "gen2-turn-done"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen1, drainState,
       lastUpdateId, updateLoopBlocked, cbInFlight, wcKeyboardLive
     >>

\* Fresh slash command (update_id > lastUpdateId) legitimately flushes an active buffer.
ReceiveFreshSlash ==
  /\ genStage \in {"gen1-open", "gen2-open"}
  /\ ~updateLoopBlocked
  /\ bufState = "buffered"
  /\ lastUpdateId < 2
  /\ lastUpdateId' = lastUpdateId + 1
  /\ bufState' = "empty"
  /\ bufGen' = 0
  /\ IF bufGen = 1
     THEN
       /\ gen1TurnRunning' = TRUE
       /\ IF FlushRunsInBufferScope \/ ActiveGen = 1
          THEN /\ turnGen1' = TRUE /\ UNCHANGED turnGen2
          ELSE /\ turnGen2' = TRUE /\ UNCHANGED turnGen1
     ELSE
       /\ turnGen2' = TRUE
       /\ UNCHANGED <<gen1TurnRunning, turnGen1>>
  /\ lastEvent' = "fresh-slash-flushed"
  /\ UNCHANGED <<genStage, drainState, updateLoopBlocked, cbInFlight, wcKeyboardLive>>

\* Replayed slash command (update_id <= lastUpdateId within the 7-day epoch window).
\* If slash-flush middleware is registered before dispatchNewUpdates(offsets),
\* it flushes an active coalescing buffer even though offsets later drops the update.
ReceiveDuplicateSlash ==
  /\ genStage \in {"gen1-open", "gen2-open"}
  /\ ~updateLoopBlocked
  /\ lastUpdateId >= 1
  /\ IF OffsetsRunBeforeSlashFlush
     THEN
       IF OffsetsBlockReplayInEpoch
       THEN
         /\ lastEvent' = "dup-slash-dropped-cleanly"
         /\ UNCHANGED <<bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning>>
       ELSE
         /\ lastEvent' = "replayed-in-epoch"
         /\ UNCHANGED <<bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning>>
     ELSE
       IF bufState = "buffered"
       THEN
         /\ bufState' = "empty"
         /\ bufGen' = 0
         /\ lastEvent' = IF OffsetsBlockReplayInEpoch THEN "dup-slash-flushed-buf" ELSE "replayed-in-epoch"
         /\ UNCHANGED <<turnGen1, turnGen2, gen1TurnRunning>>
       ELSE
         /\ lastEvent' = IF OffsetsBlockReplayInEpoch THEN "dup-slash-dropped-cleanly" ELSE "replayed-in-epoch"
         /\ UNCHANGED <<bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning>>
  /\ UNCHANGED <<genStage, drainState, lastUpdateId, updateLoopBlocked, cbInFlight, wcKeyboardLive>>

\* Replayed non-slash update (update_id <= lastUpdateId within the 7-day epoch window).
ReceiveDuplicateUpdate ==
  /\ genStage \in {"gen1-open", "gen2-open"}
  /\ ~updateLoopBlocked
  /\ lastUpdateId >= 1
  /\ lastEvent' = IF OffsetsBlockReplayInEpoch THEN "dup-blocked-in-epoch" ELSE "replayed-in-epoch"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       drainState, lastUpdateId, updateLoopBlocked, cbInFlight, wcKeyboardLive
     >>

\* /start or /sync arrives while polling is open.
StartInlineCommand ==
  /\ genStage \in {"gen1-open", "gen2-open"}
  /\ ~updateLoopBlocked
  /\ cbInFlight = "none"
  /\ updateLoopBlocked' = IF StartAndSyncDispatchAsync THEN FALSE ELSE TRUE
  /\ lastEvent' = IF StartAndSyncDispatchAsync THEN "async-cmd-dispatched" ELSE "inline-cmd-started"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       drainState, lastUpdateId, cbInFlight, wcKeyboardLive
     >>

\* A subsequent update arrives while inline /start or /sync holds grammY's sequential handleUpdates loop.
SubsequentUpdateStalled ==
  /\ updateLoopBlocked
  /\ lastEvent' = "update-loop-stalled"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       drainState, lastUpdateId, updateLoopBlocked, cbInFlight, wcKeyboardLive
     >>

\* Inline /start or /sync finishes and releases grammY's handleUpdates loop.
FinishInlineCommand ==
  /\ updateLoopBlocked
  /\ updateLoopBlocked' = FALSE
  /\ lastEvent' = "inline-cmd-finished"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       drainState, lastUpdateId, cbInFlight, wcKeyboardLive
     >>

\* telegram.ts wc: callback_query handler dispatches approvals.resolve.
TapWcCallback ==
  /\ genStage \in {"gen1-open", "gen2-open"}
  /\ ~updateLoopBlocked
  /\ cbInFlight = "none"
  /\ cbInFlight' = "wc"
  /\ wcKeyboardLive' = IF WcCallbackGuardsDoubleTap THEN FALSE ELSE TRUE
  /\ lastEvent' = "wc-started"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       drainState, lastUpdateId, updateLoopBlocked
     >>

\* Athlete double-taps the still-live wc: inline keyboard while approvals.resolve is in flight.
DoubleTapWcCallback ==
  /\ cbInFlight = "wc"
  /\ wcKeyboardLive
  /\ ~updateLoopBlocked
  /\ lastEvent' = "wc-double-tap"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       drainState, lastUpdateId, updateLoopBlocked, cbInFlight, wcKeyboardLive
     >>

\* wc: approvals.resolve succeeds and removes keyboard.
WcCallbackSucceeds ==
  /\ cbInFlight = "wc"
  /\ cbInFlight' = "none"
  /\ wcKeyboardLive' = FALSE
  /\ lastEvent' = "wc-succeeded"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       drainState, lastUpdateId, updateLoopBlocked
     >>

\* wc: approvals.resolve or sendLongMessage throws inside dispatch().
WcCallbackFails ==
  /\ cbInFlight = "wc"
  /\ cbInFlight' = "none"
  /\ wcKeyboardLive' = FALSE
  /\ lastEvent' = IF WcCallbackCatchesAndNotifies THEN "wc-error-notified" ELSE "wc-silent-failure"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       drainState, lastUpdateId, updateLoopBlocked
     >>

\* telegram.ts cg: callback_query handler removes keyboard then dispatches confirmations.confirm/cancel.
TapCgCallback ==
  /\ genStage \in {"gen1-open", "gen2-open"}
  /\ ~updateLoopBlocked
  /\ cbInFlight = "none"
  /\ cbInFlight' = "cg"
  /\ wcKeyboardLive' = FALSE
  /\ lastEvent' = "cg-started"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       drainState, lastUpdateId, updateLoopBlocked
     >>

\* cg: confirmation resolves cleanly.
CgCallbackSucceeds ==
  /\ cbInFlight = "cg"
  /\ cbInFlight' = "none"
  /\ lastEvent' = "cg-succeeded"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       drainState, lastUpdateId, updateLoopBlocked, wcKeyboardLive
     >>

\* cg: confirmations.confirm/cancel or ctx.reply throws inside dispatch().
CgCallbackFails ==
  /\ cbInFlight = "cg"
  /\ cbInFlight' = "none"
  /\ lastEvent' = IF CgCallbackCatchesAndNotifies THEN "cg-error-notified" ELSE "cg-silent-failure"
  /\ UNCHANGED <<
       genStage, bufState, bufGen, turnGen1, turnGen2, gen1TurnRunning,
       drainState, lastUpdateId, updateLoopBlocked, wcKeyboardLive
     >>

Next ==
  \/ BufferTextMessage
  \/ SealGen1
  \/ StartGen2
  \/ CaptureDrainAndFlush
  \/ TimerFlushBuffer
  \/ DrainWaitResolves
  \/ Gen1TurnFinishes
  \/ Gen2TurnFinishes
  \/ ReceiveFreshSlash
  \/ ReceiveDuplicateSlash
  \/ ReceiveDuplicateUpdate
  \/ StartInlineCommand
  \/ SubsequentUpdateStalled
  \/ FinishInlineCommand
  \/ TapWcCallback
  \/ DoubleTapWcCallback
  \/ WcCallbackSucceeds
  \/ WcCallbackFails
  \/ TapCgCallback
  \/ CgCallbackSucceeds
  \/ CgCallbackFails

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Finding TG-3 (HIGH):
\* flushBufferedChat runs inside ledger.runInScope(buf.scope, ...), so a turn
\* flushed from a gen-1 buffer stays in gen 1 and captureDrain().wait() never
\* resolves while that gen-1 turn is still running.
FlushedBufferStaysInOriginalGeneration ==
  ~(drainState = "resolved" /\ gen1TurnRunning)

\* Finding TG-6 (MEDIUM):
\* dispatchNewUpdates(offsets) runs before slash-command flushBufferedChat, so
\* a deduplicated/replayed slash update never flushes an active coalescing buffer.
DuplicateSlashNeverFlushesActiveBuffer ==
  lastEvent /= "dup-slash-flushed-buf"

\* Finding TG-5b (HIGH):
\* /start and /sync offload slow work via dispatch() instead of blocking grammY's
\* sequential handleUpdates loop ahead of later updates.
InlineCommandsNeverStallUpdateLoop ==
  lastEvent /= "update-loop-stalled"

\* Finding TG-7 (HIGH):
\* wc: and cg: callbacks inside dispatch() notify the athlete on error instead
\* of failing silently, and wc: guards against double-taps before slow execution.
CallbackFailureNotifiesAthlete ==
  /\ lastEvent /= "wc-silent-failure"
  /\ lastEvent /= "cg-silent-failure"
  /\ lastEvent /= "wc-double-tap"

\* Holding regression guard:
\* Within the 7-day epoch window, an update with update_id <= lastUpdateId
\* is never dispatched twice.
RecordedOffsetPreventsReplay ==
  lastEvent /= "replayed-in-epoch"

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessGen1DrainResolved ==
  ~(genStage = "gen2-open" /\ drainState = "resolved" /\ lastUpdateId >= 1)

WitnessDuplicateSlashWithBuffer ==
  ~(lastEvent = "dup-slash-flushed-buf" \/ (lastEvent = "dup-slash-dropped-cleanly" /\ bufState = "buffered"))

WitnessInlineOrAsyncCommand ==
  ~(lastEvent \in {"update-loop-stalled", "async-cmd-dispatched"})

WitnessCallbackFailed ==
  ~(lastEvent \in {"wc-silent-failure", "wc-error-notified", "cg-silent-failure", "cg-error-notified"})

WitnessDuplicateUpdateChecked ==
  ~(lastEvent \in {"dup-blocked-in-epoch", "replayed-in-epoch"})

====
