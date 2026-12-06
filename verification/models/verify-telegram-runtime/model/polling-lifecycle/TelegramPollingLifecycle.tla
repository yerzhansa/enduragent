---- MODULE TelegramPollingLifecycle ----
EXTENDS Naturals

\* Telegram bot polling lifecycle, TelegramWorkLedger generations, batch
\* admission after stop(), concurrent stop(), release() orphan, /update
\* self-update, makeBotShutdown drain/cleanup, and trackDirectSend sealing.
\*
\* Code anchors (sync commit 161fde5cb):
\*   - packages/core/src/channels/telegram.ts:
\*       createSecuredBot, captureDrain, waitForSnapshot, stopPolling,
\*       bot.command("start"), bot.command("sync"), bot.command("update"),
\*       createTelegramBot (sendMessage)
\*   - packages/core/src/channels/telegram-work-ledger.ts:
\*       TelegramWorkLedger (trackDirectSend, startGeneration,
\*       stopCurrentGeneration, captureSealedGenerations, capture/release)
\*   - packages/core/src/channels/npm-telegram-host.ts: createNpmTelegramHost
\*   - packages/core/src/updater.ts: selfUpdate
\*   - packages/core/src/run-binary.ts: makeBotShutdown, Telegram mode boot

CONSTANTS
  UpdateRequiresPrimaryOperator,       \* telegram.ts: /update checks host.authorization.isPrimaryOperator
  UpdateFailureNotifiesAndRecovers,    \* telegram.ts: /update install .catch notifies athlete and recovers or exits
  UpdateSuccessRunsCleanShutdown,      \* telegram.ts / npm-telegram-host.ts / updater.ts: /update runs closeRuntime + markCleanShutdown before exit
  PollingChecksResultOk,               \* telegram.ts: createSecuredBot getUpdates transformer checks result.ok before onPollingSuccess
  SealedGenerationRejectsBatchUpdates, \* telegram.ts: middleware drops remaining in-memory batch updates once generation is sealed
  StartAndSyncDispatchAsync,           \* telegram.ts: /start and /sync offload slow work via dispatch() instead of awaiting inline
  ShutdownRunsCleanupOnStopError,      \* run-binary.ts: makeBotShutdown runs closePrepared + shutdownCatalog even when deps.stop() fails
  ReleaseKeepsCurrentGeneration,       \* telegram-work-ledger.ts: capture().release() never deletes #current from #generations
  StopSerializesConcurrentCalls,       \* telegram.ts / telegram-work-ledger.ts: concurrent stop() awaits in-flight stop instead of marking stopped early
  DirectSendChecksSealed               \* telegram-work-ledger.ts: trackDirectSend rejects sealed generation with TelegramDirectSendSealedError

VARIABLES
  gen,             \* 1 | 2: active TelegramWorkLedger.#current generation
  polling,         \* "idle" | "running" | "stopping" | "stopped" | "zombie" | "exited"
  sealed,          \* BOOLEAN: #current.sealed
  stopped,         \* BOOLEAN: #current.stopped
  currentInLedger, \* BOOLEAN: #current \in #generations
  stopInFlight,    \* BOOLEAN: first bot.stop() offset-ack request is still in flight
  batchPending,    \* BOOLEAN: remaining update waiting in grammY handleUpdates in-memory batch
  inlineCmd,       \* "none" | "running": slow /start or /sync awaiting inline in handleUpdate
  updatePhase,     \* "none" | "installing"
  shutdownPhase,   \* "none" | "stopping" | "done"
  lastEvent        \* observation tag of the last transition

vars == <<
  gen, polling, sealed, stopped, currentInLedger, stopInFlight,
  batchPending, inlineCmd, updatePhase, shutdownPhase, lastEvent
>>

Events == {
  "init",
  "started",
  "poll-ok",
  "poll-ok-on-err",
  "poll-fail-on-err",
  "cmd-dispatched-async",
  "inline-cmd-started",
  "inline-cmd-finished",
  "stop-begun",
  "concurrent-stop-waited",
  "concurrent-stop-premature",
  "stop-resolved",
  "batch-rejected-after-seal",
  "batch-admitted-after-seal",
  "release-kept-current",
  "release-orphaned-current",
  "restarted-gen2",
  "direct-send-ok",
  "direct-send-blocked-sealed",
  "direct-send-admitted-sealed",
  "update-non-primary-rejected",
  "update-non-primary",
  "update-installing",
  "update-clean-exit",
  "update-unclean",
  "update-recovered",
  "update-zombie",
  "shutdown-started",
  "shutdown-clean",
  "inline-blocked-shutdown",
  "shutdown-clean-after-stop-err",
  "exit-no-cleanup"
}

TypeOK ==
  /\ gen \in {1, 2}
  /\ polling \in {"idle", "running", "stopping", "stopped", "zombie", "exited"}
  /\ sealed \in BOOLEAN
  /\ stopped \in BOOLEAN
  /\ currentInLedger \in BOOLEAN
  /\ stopInFlight \in BOOLEAN
  /\ batchPending \in BOOLEAN
  /\ inlineCmd \in {"none", "running"}
  /\ updatePhase \in {"none", "installing"}
  /\ shutdownPhase \in {"none", "stopping", "done"}
  /\ lastEvent \in Events

Init ==
  /\ gen = 1
  /\ polling = "idle"
  /\ sealed = FALSE
  /\ stopped = FALSE
  /\ currentInLedger = TRUE
  /\ stopInFlight = FALSE
  /\ batchPending = FALSE
  /\ inlineCmd = "none"
  /\ updatePhase = "none"
  /\ shutdownPhase = "none"
  /\ lastEvent = "init"

\* telegram.ts: start() -> ledger.startGeneration(() => bot.start())
StartPolling ==
  /\ polling = "idle"
  /\ shutdownPhase = "none"
  /\ updatePhase = "none"
  /\ polling' = "running"
  /\ lastEvent' = "started"
  /\ UNCHANGED <<
       gen, sealed, stopped, currentInLedger, stopInFlight,
       batchPending, inlineCmd, updatePhase, shutdownPhase
     >>

\* grammY fetchUpdates receives a multi-update batch with { ok: true };
\* an extra update remains in handleUpdates's in-memory array.
PollGetUpdatesOk ==
  /\ polling = "running"
  /\ ~batchPending
  /\ shutdownPhase = "none"
  /\ updatePhase = "none"
  /\ batchPending' = TRUE
  /\ lastEvent' = "poll-ok"
  /\ UNCHANGED <<
       gen, polling, sealed, stopped, currentInLedger, stopInFlight,
       inlineCmd, updatePhase, shutdownPhase
     >>

\* telegram.ts createSecuredBot: getUpdates returns JSON { ok: false } (500/429/401/409).
\* grammY transformers see the raw envelope before callApi throws GrammyError.
PollGetUpdatesError ==
  /\ polling = "running"
  /\ shutdownPhase = "none"
  /\ updatePhase = "none"
  /\ lastEvent' = IF PollingChecksResultOk THEN "poll-fail-on-err" ELSE "poll-ok-on-err"
  /\ UNCHANGED <<
       gen, polling, sealed, stopped, currentInLedger, stopInFlight,
       batchPending, inlineCmd, updatePhase, shutdownPhase
     >>

\* telegram.ts: /start (resetSession) or /sync (operations.sync) arrives.
StartInlineCommand ==
  /\ polling = "running"
  /\ inlineCmd = "none"
  /\ shutdownPhase = "none"
  /\ updatePhase = "none"
  /\ inlineCmd' = IF StartAndSyncDispatchAsync THEN "none" ELSE "running"
  /\ lastEvent' = IF StartAndSyncDispatchAsync THEN "cmd-dispatched-async" ELSE "inline-cmd-started"
  /\ UNCHANGED <<
       gen, polling, sealed, stopped, currentInLedger, stopInFlight,
       batchPending, updatePhase, shutdownPhase
     >>

\* Inline /start or /sync finishes before shutdown.
FinishInlineCommand ==
  /\ inlineCmd = "running"
  /\ polling \notin {"exited", "zombie"}
  /\ inlineCmd' = "none"
  /\ lastEvent' = "inline-cmd-finished"
  /\ UNCHANGED <<
       gen, polling, sealed, stopped, currentInLedger, stopInFlight,
       batchPending, updatePhase, shutdownPhase
     >>

\* telegram.ts stopPolling() -> ledger.stopCurrentGeneration(() => bot.stop()):
\* seals #current and flips grammY pollingRunning = FALSE synchronously while
\* bot.stop()'s getUpdates offset-ack call is still in flight.
BeginStopPolling ==
  /\ polling = "running"
  /\ ~stopInFlight
  /\ shutdownPhase = "none"
  /\ updatePhase = "none"
  /\ polling' = "stopping"
  /\ sealed' = TRUE
  /\ stopInFlight' = TRUE
  /\ lastEvent' = "stop-begun"
  /\ UNCHANGED <<
       gen, stopped, currentInLedger, batchPending, inlineCmd, updatePhase, shutdownPhase
     >>

\* A second concurrent stopPolling() runs while the first bot.stop() is in flight.
\* Without serialization, grammY bot.stop() sees pollingRunning = FALSE, resolves
\* immediately, and stopCurrentGeneration sets scope.stopped = TRUE prematurely.
ConcurrentStopPolling ==
  /\ polling = "stopping"
  /\ stopInFlight
  /\ ~stopped
  /\ stopped' = IF StopSerializesConcurrentCalls THEN FALSE ELSE TRUE
  /\ lastEvent' =
       IF StopSerializesConcurrentCalls
       THEN "concurrent-stop-waited"
       ELSE "concurrent-stop-premature"
  /\ UNCHANGED <<
       gen, polling, sealed, currentInLedger, stopInFlight,
       batchPending, inlineCmd, updatePhase, shutdownPhase
     >>

\* The first bot.stop() call resolves cleanly.
FirstStopResolves ==
  /\ polling = "stopping"
  /\ stopInFlight
  /\ shutdownPhase = "none"
  /\ polling' = "stopped"
  /\ stopped' = TRUE
  /\ stopInFlight' = FALSE
  /\ lastEvent' = "stop-resolved"
  /\ UNCHANGED <<
       gen, sealed, currentInLedger, batchPending, inlineCmd, updatePhase, shutdownPhase
     >>

\* grammY handleUpdates advances to the next in-memory update after stop() sealed polling.
ProcessRemainingBatchUpdate ==
  /\ batchPending
  /\ sealed
  /\ polling \in {"stopping", "stopped"}
  /\ batchPending' = FALSE
  /\ lastEvent' =
       IF SealedGenerationRejectsBatchUpdates
       THEN "batch-rejected-after-seal"
       ELSE "batch-admitted-after-seal"
  /\ UNCHANGED <<
       gen, polling, sealed, stopped, currentInLedger, stopInFlight,
       inlineCmd, updatePhase, shutdownPhase
     >>

\* telegram-work-ledger.ts captureSealedGenerations().release():
\* releases drained generations when sealed && stopped && work.size === 0.
CaptureDrainRelease ==
  /\ polling = "stopped"
  /\ sealed
  /\ stopped
  /\ currentInLedger
  /\ shutdownPhase = "none"
  /\ updatePhase = "none"
  /\ currentInLedger' = IF ReleaseKeepsCurrentGeneration THEN TRUE ELSE FALSE
  /\ lastEvent' =
       IF ReleaseKeepsCurrentGeneration
       THEN "release-kept-current"
       ELSE "release-orphaned-current"
  /\ UNCHANGED <<
       gen, polling, sealed, stopped, stopInFlight,
       batchPending, inlineCmd, updatePhase, shutdownPhase
     >>

\* telegram-work-ledger.ts startGeneration(): creates generation 2 when #current.sealed.
RestartPolling ==
  /\ gen = 1
  /\ polling = "stopped"
  /\ sealed
  /\ stopped
  /\ shutdownPhase = "none"
  /\ updatePhase = "none"
  /\ gen' = 2
  /\ polling' = "running"
  /\ sealed' = FALSE
  /\ stopped' = FALSE
  /\ currentInLedger' = TRUE
  /\ batchPending' = FALSE
  /\ inlineCmd' = "none"
  /\ lastEvent' = "restarted-gen2"
  /\ UNCHANGED <<stopInFlight, updatePhase, shutdownPhase>>

\* telegram.ts sendMessage -> ledger.trackDirectSend():
\* rejects sealed generations with TelegramDirectSendSealedError.
AttemptDirectSend ==
  /\ polling \in {"running", "stopping", "stopped"}
  /\ lastEvent' =
       IF ~sealed THEN "direct-send-ok"
       ELSE IF DirectSendChecksSealed THEN "direct-send-blocked-sealed"
       ELSE "direct-send-admitted-sealed"
  /\ UNCHANGED <<
       gen, polling, sealed, stopped, currentInLedger, stopInFlight,
       batchPending, inlineCmd, updatePhase, shutdownPhase
     >>

\* telegram.ts bot.command("update"): non-primary sender invokes /update.
TriggerUpdateNonPrimary ==
  /\ polling = "running"
  /\ shutdownPhase = "none"
  /\ updatePhase = "none"
  /\ IF UpdateRequiresPrimaryOperator
     THEN
       /\ lastEvent' = "update-non-primary-rejected"
       /\ UNCHANGED <<polling, sealed, stopped, updatePhase>>
     ELSE
       /\ polling' = "stopped"
       /\ sealed' = TRUE
       /\ stopped' = TRUE
       /\ updatePhase' = "installing"
       /\ lastEvent' = "update-non-primary"
  /\ UNCHANGED <<gen, currentInLedger, stopInFlight, batchPending, inlineCmd, shutdownPhase>>

\* telegram.ts bot.command("update"): primary operator triggers stopPolling -> captureDrain -> release.install.
TriggerUpdatePrimary ==
  /\ polling = "running"
  /\ shutdownPhase = "none"
  /\ updatePhase = "none"
  /\ polling' = "stopped"
  /\ sealed' = TRUE
  /\ stopped' = TRUE
  /\ updatePhase' = "installing"
  /\ lastEvent' = "update-installing"
  /\ UNCHANGED <<gen, currentInLedger, stopInFlight, batchPending, inlineCmd, shutdownPhase>>

\* updater.ts selfUpdate(): npm install -g succeeds; telegram.ts then exits through release.shutdown() (makeBotShutdown).
UpdateInstallSucceeds ==
  /\ updatePhase = "installing"
  /\ updatePhase' = "none"
  /\ polling' = "exited"
  /\ lastEvent' = IF UpdateSuccessRunsCleanShutdown THEN "update-clean-exit" ELSE "update-unclean"
  /\ UNCHANGED <<
       gen, sealed, stopped, currentInLedger, stopInFlight,
       batchPending, inlineCmd, shutdownPhase
     >>

\* updater.ts selfUpdate(): npm install -g throws after stopPolling() already stopped the bot; telegram.ts replies and exits through release.shutdown().
UpdateInstallFails ==
  /\ updatePhase = "installing"
  /\ updatePhase' = "none"
  /\ polling' = IF UpdateFailureNotifiesAndRecovers THEN "exited" ELSE "zombie"
  /\ lastEvent' = IF UpdateFailureNotifiesAndRecovers THEN "update-recovered" ELSE "update-zombie"
  /\ UNCHANGED <<
       gen, sealed, stopped, currentInLedger, stopInFlight,
       batchPending, inlineCmd, shutdownPhase
     >>

\* run-binary.ts onSignal -> makeBotShutdown: calls deps.stop() before the 10s drain race.
SignalShutdown ==
  /\ polling = "running"
  /\ shutdownPhase = "none"
  /\ updatePhase = "none"
  /\ polling' = "stopping"
  /\ sealed' = TRUE
  /\ stopInFlight' = TRUE
  /\ shutdownPhase' = "stopping"
  /\ lastEvent' = "shutdown-started"
  /\ UNCHANGED <<gen, stopped, currentInLedger, batchPending, inlineCmd, updatePhase>>

\* makeBotShutdown: deps.stop() resolves -> captureDrain().wait() + release() -> cleanup -> exit(0).
ShutdownStopSucceeds ==
  /\ shutdownPhase = "stopping"
  /\ stopInFlight
  /\ stopInFlight' = FALSE
  /\ stopped' = TRUE
  /\ polling' = "exited"
  /\ shutdownPhase' = "done"
  /\ currentInLedger' = IF ReleaseKeepsCurrentGeneration THEN currentInLedger ELSE FALSE
  /\ lastEvent' = IF inlineCmd = "running" THEN "inline-blocked-shutdown" ELSE "shutdown-clean"
  /\ UNCHANGED <<gen, sealed, batchPending, inlineCmd, updatePhase>>

\* makeBotShutdown: deps.stop() throws -> catch -> finally { deps.exit(0) }.
ShutdownStopFails ==
  /\ shutdownPhase = "stopping"
  /\ stopInFlight
  /\ stopInFlight' = FALSE
  /\ polling' = "exited"
  /\ shutdownPhase' = "done"
  /\ lastEvent' =
       IF ShutdownRunsCleanupOnStopError
       THEN "shutdown-clean-after-stop-err"
       ELSE "exit-no-cleanup"
  /\ UNCHANGED <<gen, sealed, stopped, currentInLedger, batchPending, inlineCmd, updatePhase>>

Next ==
  \/ StartPolling
  \/ PollGetUpdatesOk
  \/ PollGetUpdatesError
  \/ StartInlineCommand
  \/ FinishInlineCommand
  \/ BeginStopPolling
  \/ ConcurrentStopPolling
  \/ FirstStopResolves
  \/ ProcessRemainingBatchUpdate
  \/ CaptureDrainRelease
  \/ RestartPolling
  \/ AttemptDirectSend
  \/ TriggerUpdateNonPrimary
  \/ TriggerUpdatePrimary
  \/ UpdateInstallSucceeds
  \/ UpdateInstallFails
  \/ SignalShutdown
  \/ ShutdownStopSucceeds
  \/ ShutdownStopFails

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Guard (Finding TG-1 fixed):
\* /update requires isPrimaryOperator, never leaves the bot a dead silent zombie
\* when release.install fails, and runs clean shutdown (closeRuntime/markCleanShutdown)
\* before exiting on success.
FailedSelfUpdateNeverStrandsBot ==
  /\ polling /= "zombie"
  /\ lastEvent /= "update-non-primary"
  /\ lastEvent /= "update-unclean"

\* Finding TG-2 (CRITICAL):
\* onPollingSuccess fires only on getUpdates { ok: true }, never on { ok: false } API errors.
PollingSuccessRequiresOkResponse ==
  lastEvent /= "poll-ok-on-err"

\* Finding TG-4 (HIGH):
\* Once stop() seals polling in NPM mode, remaining updates in grammY's in-memory
\* batch are never admitted or recorded in TelegramUpdateOffsetStore.
StoppedBotAdmitsNoRemainingBatchUpdates ==
  lastEvent /= "batch-admitted-after-seal"

\* Finding TG-5 (HIGH):
\* /start and /sync never block shutdown ahead of the 10s drain timeout, a failing
\* deps.stop() still runs closeRuntime() + modelCatalog.shutdown(), and release()
\* never orphans #current from #generations.
ShutdownBoundsInlineCommandsAndRunsCleanup ==
  /\ currentInLedger
  /\ lastEvent /= "inline-blocked-shutdown"
  /\ lastEvent /= "exit-no-cleanup"

\* Finding TG-6b (MEDIUM):
\* Concurrent stop() calls never mark scope.stopped = TRUE while the first
\* bot.stop() request is still in flight.
ConcurrentStopPreservesInFlightStop ==
  ~(stopInFlight /\ stopped)

\* Holding regression guard:
\* Once the active generation is sealed, trackDirectSend rejects new direct sends.
SealedGenerationBlocksDirectSend ==
  lastEvent /= "direct-send-admitted-sealed"

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessSelfUpdateReached ==
  ~(updatePhase = "installing")

WitnessPollErrorObserved ==
  ~(lastEvent \in {"poll-ok-on-err", "poll-fail-on-err"})

WitnessBatchProcessedAfterSeal ==
  ~(lastEvent \in {"batch-admitted-after-seal", "batch-rejected-after-seal"})

WitnessShutdownCompleted ==
  ~(shutdownPhase = "done")

WitnessConcurrentStopObserved ==
  ~(lastEvent \in {"concurrent-stop-premature", "concurrent-stop-waited"})

WitnessDirectSendWhileSealed ==
  ~(lastEvent \in {"direct-send-blocked-sealed", "direct-send-admitted-sealed"})

====
