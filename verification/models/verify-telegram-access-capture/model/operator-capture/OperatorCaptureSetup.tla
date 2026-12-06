---- MODULE OperatorCaptureSetup ----
EXTENDS Naturals

\* Telegram operator capture lifecycle (captureAndPersistOperator), handoff to
\* the main Telegram bot in runBinary, and setup.ts secret commit/cleanup
\* across overwrite decline and post-commit capture cancellation/errors.
\*
\* Code anchors (sync commit 9227e874b):
\*   - packages/core/src/channels/operator-capture.ts:
\*       captureAndPersistOperator, skipCaptureOnInterrupt
\*   - packages/core/src/run-binary.ts:
\*       makeReadlineConfirm, runStartupCapture, Telegram boot
\*   - packages/core/src/setup.ts:
\*       runSetupWizard, _runWizardCore, runOperatorCaptureStep, _guardedCleanup

CONSTANTS
  CaptureAwaitsBotStopCleanly,       \* operator-capture.ts: awaits bot.stop() and polling settlement with error catch before returning
  CapturePrintsCodeAfterDropPending, \* operator-capture.ts: prints pairing code inside onStart after drop_pending_updates completes
  SetupClearsCreatedAfterCommit,     \* setup.ts: clears ctx.createdThisRun once config.yaml is committed, before runOperatorCaptureStep
  SetupCleansUpOnDeclineOverwrite    \* setup.ts: cleans up newly created backend secrets when declining config.yaml overwrite

VARIABLES
  entryPoint,          \* "run-binary" | "setup" (fixed at boot)
  captureStage,        \* "inactive" | "getme_ok" | "polling" | "awaiting_stop" | "confirming" | "returned"
  captureBot,          \* "stopped" | "dropping_pending" | "running" | "stopping"
  codePrinted,         \* BOOLEAN: pairing code has been displayed to operator
  userSentEarlyCode,   \* BOOLEAN: operator sent pairing code while drop_pending_updates was still in flight
  captured,            \* BOOLEAN: matching pairing code update arrived in capture middleware
  mainBotPolling,      \* BOOLEAN: run-binary.ts started the main Telegram bot polling loop
  unhandledRejection,  \* TRUE if unawaited bot.stop() or detached bot.start() rejected without catch
  droppedUserCode,     \* TRUE if drop_pending_updates dropped a pairing code sent after it was printed
  setupStage,          \* "na" | "collect_secrets" | "confirm_write" | "post_commit_capture" | "done"
  secretState,         \* "none" | "uncommitted" | "committed" | "cleaned" | "deleted_live"
  trackedInCtx         \* BOOLEAN: ctx.createdThisRun still contains newly created backend secrets

captureVars == <<captureStage, captureBot, codePrinted, userSentEarlyCode, captured, mainBotPolling, unhandledRejection, droppedUserCode>>
setupVars == <<setupStage, secretState, trackedInCtx>>
vars == <<
  entryPoint, captureStage, captureBot, codePrinted, userSentEarlyCode,
  captured, mainBotPolling, unhandledRejection, droppedUserCode,
  setupStage, secretState, trackedInCtx
>>

TypeOK ==
  /\ entryPoint \in {"run-binary", "setup"}
  /\ captureStage \in {"inactive", "getme_ok", "polling", "awaiting_stop", "confirming", "returned"}
  /\ captureBot \in {"stopped", "dropping_pending", "running", "stopping"}
  /\ codePrinted \in BOOLEAN
  /\ userSentEarlyCode \in BOOLEAN
  /\ captured \in BOOLEAN
  /\ mainBotPolling \in BOOLEAN
  /\ unhandledRejection \in BOOLEAN
  /\ droppedUserCode \in BOOLEAN
  /\ setupStage \in {"na", "collect_secrets", "confirm_write", "post_commit_capture", "done"}
  /\ secretState \in {"none", "uncommitted", "committed", "cleaned", "deleted_live"}
  /\ trackedInCtx \in BOOLEAN

Init ==
  /\ entryPoint \in {"run-binary", "setup"}
  /\ captureStage = IF entryPoint = "run-binary" THEN "getme_ok" ELSE "inactive"
  /\ captureBot = "stopped"
  /\ codePrinted = FALSE
  /\ userSentEarlyCode = FALSE
  /\ captured = FALSE
  /\ mainBotPolling = FALSE
  /\ unhandledRejection = FALSE
  /\ droppedUserCode = FALSE
  /\ setupStage = IF entryPoint = "setup" THEN "collect_secrets" ELSE "na"
  /\ secretState = "none"
  /\ trackedInCtx = FALSE

\* ---------------------------------------------------------------- captureAndPersistOperator (ACC-4)

\* After getMe() succeeds, captureAndPersistOperator begins bot.start({ drop_pending_updates: true }).
CaptureStartPolling ==
  /\ captureStage = "getme_ok"
  /\ captureStage' = "polling"
  /\ captureBot' = "dropping_pending"
  /\ codePrinted' = IF CapturePrintsCodeAfterDropPending THEN FALSE ELSE TRUE
  /\ UNCHANGED <<entryPoint, userSentEarlyCode, captured, mainBotPolling, unhandledRejection, droppedUserCode>>
  /\ UNCHANGED setupVars

\* Operator sees the printed pairing code early and sends it before drop_pending_updates finishes.
UserSendsCodeBeforeDropDone ==
  /\ captureStage = "polling"
  /\ captureBot = "dropping_pending"
  /\ codePrinted
  /\ ~userSentEarlyCode
  /\ userSentEarlyCode' = TRUE
  /\ UNCHANGED <<entryPoint, captureStage, captureBot, codePrinted, captured, mainBotPolling, unhandledRejection, droppedUserCode>>
  /\ UNCHANGED setupVars

\* drop_pending_updates completes and polling starts (onStart fires).
CaptureDropPendingCompletes ==
  /\ captureStage = "polling"
  /\ captureBot = "dropping_pending"
  /\ captureBot' = "running"
  /\ codePrinted' = TRUE
  /\ droppedUserCode' = (droppedUserCode \/ userSentEarlyCode)
  /\ userSentEarlyCode' = FALSE
  /\ UNCHANGED <<entryPoint, captureStage, captured, mainBotPolling, unhandledRejection>>
  /\ UNCHANGED setupVars

\* Matching pairing code arrives in capture middleware; middleware calls bot.stop().
CaptureReceivesCode ==
  /\ captureStage = "polling"
  /\ captureBot = "running"
  /\ codePrinted
  /\ captured' = TRUE
  /\ captureBot' = "stopping"
  /\ captureStage' = "awaiting_stop"
  /\ UNCHANGED <<entryPoint, codePrinted, userSentEarlyCode, mainBotPolling, unhandledRejection, droppedUserCode>>
  /\ UNCHANGED setupVars

\* The capture timeout or a Ctrl+C skip ends the window, from bot.start() on, and calls bot.stop().
CaptureTimeoutFires ==
  /\ captureStage = "polling"
  /\ captureBot \in {"dropping_pending", "running"}
  /\ captureBot' = "stopping"
  /\ captureStage' = IF CaptureAwaitsBotStopCleanly THEN "awaiting_stop" ELSE "returned"
  /\ UNCHANGED <<entryPoint, codePrinted, userSentEarlyCode, captured, mainBotPolling, unhandledRejection, droppedUserCode>>
  /\ UNCHANGED setupVars

\* Capture bot's stop() and start() settle without error.
CaptureStopSettlesOk ==
  /\ captureBot = "stopping"
  /\ captureBot' = "stopped"
  /\ captureStage' =
       IF captureStage = "awaiting_stop" THEN
         IF captured THEN "confirming" ELSE "returned"
       ELSE
         captureStage
  /\ UNCHANGED <<entryPoint, codePrinted, userSentEarlyCode, captured, mainBotPolling, unhandledRejection, droppedUserCode>>
  /\ UNCHANGED setupVars

\* Capture bot's stop() or detached start() rejects with a network/API error.
CaptureStopOrStartRejects ==
  /\ captureBot = "stopping"
  /\ captureBot' = "stopped"
  /\ IF CaptureAwaitsBotStopCleanly THEN
       /\ UNCHANGED unhandledRejection
       /\ captureStage' =
            IF captureStage = "awaiting_stop" THEN
              IF captured THEN "confirming" ELSE "returned"
            ELSE
              captureStage
     ELSE
       \* Unawaited void bot.stop() or detached bot.start() after Promise.race has no .catch().
       /\ unhandledRejection' = TRUE
       /\ captureStage' = IF captureStage = "awaiting_stop" THEN "returned" ELSE captureStage
  /\ UNCHANGED <<entryPoint, codePrinted, userSentEarlyCode, captured, mainBotPolling, droppedUserCode>>
  /\ UNCHANGED setupVars

\* Confirmation prompt (makeReadlineConfirm or setup Clack confirm) resolves and capture returns.
CaptureConfirmOutcome ==
  /\ captureStage = "confirming"
  /\ captureStage' = "returned"
  /\ UNCHANGED <<entryPoint, captureBot, codePrinted, userSentEarlyCode, captured, mainBotPolling, unhandledRejection, droppedUserCode>>
  /\ UNCHANGED setupVars

\* run-binary.ts returns from runStartupCapture and immediately starts main Telegram bot polling.
MainBotStartsPolling ==
  /\ entryPoint = "run-binary"
  /\ captureStage = "returned"
  /\ ~mainBotPolling
  /\ mainBotPolling' = TRUE
  /\ UNCHANGED <<entryPoint, captureStage, captureBot, codePrinted, userSentEarlyCode, captured, unhandledRejection, droppedUserCode>>
  /\ UNCHANGED setupVars

\* ---------------------------------------------------------------- setup.ts secret commit & cleanup (ACC-5)

\* _runWizardCore creates a new 1Password / Keychain secret and tracks it in ctx.createdThisRun.
SetupCollectSecrets ==
  /\ entryPoint = "setup"
  /\ setupStage = "collect_secrets"
  /\ setupStage' = "confirm_write"
  /\ secretState' = "uncommitted"
  /\ trackedInCtx' = TRUE
  /\ UNCHANGED <<entryPoint>>
  /\ UNCHANGED captureVars

\* User cancels or an error occurs before config.yaml is written -> guarded/orphan cleanup deletes secret.
SetupAbortBeforeCommit ==
  /\ entryPoint = "setup"
  /\ setupStage = "confirm_write"
  /\ setupStage' = "done"
  /\ secretState' = "cleaned"
  /\ trackedInCtx' = FALSE
  /\ UNCHANGED <<entryPoint>>
  /\ UNCHANGED captureVars

\* Existing config.yaml prompt: user declines overwrite (!ok at setup.ts:676-679).
SetupDeclineOverwrite ==
  /\ entryPoint = "setup"
  /\ setupStage = "confirm_write"
  /\ setupStage' = "done"
  /\ IF SetupCleansUpOnDeclineOverwrite THEN
       /\ secretState' = "cleaned"
       /\ trackedInCtx' = FALSE
     ELSE
       \* Returns immediately without cleaning up newly created backend secrets!
       /\ UNCHANGED <<secretState, trackedInCtx>>
  /\ UNCHANGED <<entryPoint>>
  /\ UNCHANGED captureVars

\* config.yaml (and OAuth profile if any) is committed to disk; wizard enters runOperatorCaptureStep.
SetupCommitConfig ==
  /\ entryPoint = "setup"
  /\ setupStage = "confirm_write"
  /\ setupStage' = "post_commit_capture"
  /\ secretState' = "committed"
  /\ trackedInCtx' = IF SetupClearsCreatedAfterCommit THEN FALSE ELSE trackedInCtx
  /\ captureStage' = "getme_ok"
  /\ UNCHANGED <<entryPoint, captureBot, codePrinted, userSentEarlyCode, captured, mainBotPolling, unhandledRejection, droppedUserCode>>

\* runOperatorCaptureStep returns normally -> setup finishes with outro().
SetupCaptureStepCompletes ==
  /\ entryPoint = "setup"
  /\ setupStage = "post_commit_capture"
  /\ captureStage = "returned"
  /\ captureBot = "stopped"
  /\ setupStage' = "done"
  /\ UNCHANGED <<entryPoint, secretState, trackedInCtx>>
  /\ UNCHANGED captureVars

\* User cancels (handleCancel / SIGINT) or an error throws during runOperatorCaptureStep ->
\* runSetupWizard's catch calls _guardedCleanup(ctx, binary) or handleCancel prints delete commands.
SetupCaptureStepErrorOrCancel ==
  /\ entryPoint = "setup"
  /\ setupStage = "post_commit_capture"
  /\ captureStage \in {"getme_ok", "confirming", "returned"}
  /\ captureBot = "stopped"
  /\ setupStage' = "done"
  /\ captureStage' = "inactive"
  /\ IF trackedInCtx THEN
       \* ctx.createdThisRun was never cleared after commit: cleanup deletes/targets live secrets!
       /\ secretState' = "deleted_live"
       /\ trackedInCtx' = FALSE
     ELSE
       /\ UNCHANGED <<secretState, trackedInCtx>>
  /\ UNCHANGED <<entryPoint, captureBot, codePrinted, userSentEarlyCode, captured, mainBotPolling, unhandledRejection, droppedUserCode>>

Next ==
  \/ CaptureStartPolling
  \/ UserSendsCodeBeforeDropDone
  \/ CaptureDropPendingCompletes
  \/ CaptureReceivesCode
  \/ CaptureTimeoutFires
  \/ CaptureStopSettlesOk
  \/ CaptureStopOrStartRejects
  \/ CaptureConfirmOutcome
  \/ MainBotStartsPolling
  \/ SetupCollectSecrets
  \/ SetupAbortBeforeCommit
  \/ SetupDeclineOverwrite
  \/ SetupCommitConfig
  \/ SetupCaptureStepCompletes
  \/ SetupCaptureStepErrorOrCancel

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Rule 4 (Finding ACC-4, CRITICAL):
\* captureAndPersistOperator stops polling cleanly (catching errors) before returning to runBinary
\* so the main bot never collides in a 409 Conflict or unhandled rejection, and prints the pairing
\* code only after drop_pending_updates setup completes.
CaptureStopsCleanlyBeforeMainBot ==
  /\ ~(mainBotPolling /\ captureBot /= "stopped")
  /\ ~unhandledRejection
  /\ ~droppedUserCode

\* Rule 5 (Finding ACC-5, HIGH):
\* Once setup.ts commits config.yaml, ctx.createdThisRun is cleared so an error or cancel during
\* runOperatorCaptureStep never deletes live secrets; declining overwrite still cleans up newly
\* created uncommitted secrets.
SetupNeverDeletesCommittedSecrets ==
  /\ secretState /= "deleted_live"
  /\ (setupStage = "done" => secretState /= "uncommitted")

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessMainBotStartsAfterCapture ==
  ~mainBotPolling

WitnessSetupCommitsAndFinishes ==
  ~(setupStage = "done" /\ secretState = "committed")

====
