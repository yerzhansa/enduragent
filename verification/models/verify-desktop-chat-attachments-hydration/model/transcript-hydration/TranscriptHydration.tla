------------------------- MODULE TranscriptHydration -------------------------
(*
 * Desktop Chat transcript pagination, restart-required recovery, disposal gating,
 * and synchronous loadEarlier() handoff during onChange(ready).
 *
 * Mirrors:
 *   apps/desktop-renderer/src/chat/hydration.ts
 *     - createTranscriptHydrator(): start(), loadEarlier(), retry(), dispose(), load()
 *)
EXTENDS Naturals

CONSTANTS
  HydratorClearsTaskBeforePublishingReady, \* Finding AH-4 (FALSE in current code)
  HydratorGuardsConcurrentLoad,            \* Holding guard 1 (TRUE in current code)
  RestartRequiredClearsAndLimitsRetry,     \* Holding guard 2 (TRUE in current code)
  HydratorChecksDisposedBeforePublish      \* Holding guard 3 (TRUE in current code)

VARIABLES
  status,                       \* "idle" | "loading" | "ready" | "failed"
  hasEarlier,                   \* BOOLEAN: nextCursor !== null
  hasStaleTurns,                \* BOOLEAN: turns from previous cursor exist
  disposed,                     \* BOOLEAN: dispose() was called
  inFlightCount,                \* 0..2: concurrent readPage calls
  taskStillHeldDuringReadyHook, \* BOOLEAN: applyPage published ready BEFORE pending.finally cleared task
  restartRecoveryInFlight,      \* BOOLEAN: inside single restart-required retry (cursor=null)
  didLoadEarlierPage,           \* BOOLEAN: witness for clean page-2 loadEarlier
  didRecoverRestart,            \* BOOLEAN: witness for clean restart-required recovery
  didDisposeSafely,             \* BOOLEAN: witness for clean dispose during load
  syncLoadEarlierDropped,       \* BOOLEAN: AH-4 violated
  concurrentHydrationRequests,  \* BOOLEAN: holding guard 1 violated
  restartLoopOrStaleTurns,      \* BOOLEAN: holding guard 2 violated
  publishedAfterDispose         \* BOOLEAN: holding guard 3 violated

vars == <<
  status, hasEarlier, hasStaleTurns, disposed, inFlightCount,
  taskStillHeldDuringReadyHook, restartRecoveryInFlight,
  didLoadEarlierPage, didRecoverRestart, didDisposeSafely,
  syncLoadEarlierDropped, concurrentHydrationRequests,
  restartLoopOrStaleTurns, publishedAfterDispose
>>

TypeOK ==
  /\ status \in {"idle", "loading", "ready", "failed"}
  /\ hasEarlier \in BOOLEAN
  /\ hasStaleTurns \in BOOLEAN
  /\ disposed \in BOOLEAN
  /\ inFlightCount \in 0..2
  /\ taskStillHeldDuringReadyHook \in BOOLEAN
  /\ restartRecoveryInFlight \in BOOLEAN
  /\ didLoadEarlierPage \in BOOLEAN
  /\ didRecoverRestart \in BOOLEAN
  /\ didDisposeSafely \in BOOLEAN
  /\ syncLoadEarlierDropped \in BOOLEAN
  /\ concurrentHydrationRequests \in BOOLEAN
  /\ restartLoopOrStaleTurns \in BOOLEAN
  /\ publishedAfterDispose \in BOOLEAN

Init ==
  /\ status = "idle"
  /\ hasEarlier = FALSE
  /\ hasStaleTurns = FALSE
  /\ disposed = FALSE
  /\ inFlightCount = 0
  /\ taskStillHeldDuringReadyHook = FALSE
  /\ restartRecoveryInFlight = FALSE
  /\ didLoadEarlierPage = FALSE
  /\ didRecoverRestart = FALSE
  /\ didDisposeSafely = FALSE
  /\ syncLoadEarlierDropped = FALSE
  /\ concurrentHydrationRequests = FALSE
  /\ restartLoopOrStaleTurns = FALSE
  /\ publishedAfterDispose = FALSE

\* start() kicks off initial page load
StartInitialLoad ==
  /\ ~disposed
  /\ status = "idle"
  /\ inFlightCount = 0
  /\ status' = "loading"
  /\ inFlightCount' = 1
  /\ UNCHANGED <<hasEarlier, hasStaleTurns, disposed, taskStillHeldDuringReadyHook,
                 restartRecoveryInFlight, didLoadEarlierPage, didRecoverRestart,
                 didDisposeSafely, syncLoadEarlierDropped, concurrentHydrationRequests,
                 restartLoopOrStaleTurns, publishedAfterDispose>>

\* Concurrent loadEarlier() or retry() while readPage is already in flight (holding guard 1)
ConcurrentLoadAttempt ==
  /\ ~disposed
  /\ status = "loading"
  /\ inFlightCount = 1
  /\ ~HydratorGuardsConcurrentLoad
  /\ inFlightCount' = 2
  /\ concurrentHydrationRequests' = TRUE
  /\ UNCHANGED <<status, hasEarlier, hasStaleTurns, disposed, taskStillHeldDuringReadyHook,
                 restartRecoveryInFlight, didLoadEarlierPage, didRecoverRestart,
                 didDisposeSafely, syncLoadEarlierDropped, restartLoopOrStaleTurns,
                 publishedAfterDispose>>

\* readPage resolves with status="page" and nextCursor != null; applyPage publishes "ready"
ReadPageResolvesWithMore ==
  /\ status = "loading"
  /\ inFlightCount > 0
  /\ ~restartRecoveryInFlight
  /\ IF disposed
       THEN /\ inFlightCount' = inFlightCount - 1
            /\ IF HydratorChecksDisposedBeforePublish
                 THEN /\ didDisposeSafely' = TRUE
                      /\ UNCHANGED <<status, hasEarlier, hasStaleTurns,
                                     taskStillHeldDuringReadyHook, publishedAfterDispose>>
                 ELSE /\ status' = "ready"
                      /\ publishedAfterDispose' = TRUE
                      /\ UNCHANGED <<hasEarlier, hasStaleTurns,
                                     taskStillHeldDuringReadyHook, didDisposeSafely>>
       ELSE /\ status' = "ready"
            /\ hasEarlier' = TRUE
            /\ hasStaleTurns' = TRUE
            /\ inFlightCount' = inFlightCount - 1
            /\ taskStillHeldDuringReadyHook' = ~HydratorClearsTaskBeforePublishingReady
            /\ UNCHANGED <<didDisposeSafely, publishedAfterDispose>>
  /\ UNCHANGED <<disposed, restartRecoveryInFlight, didLoadEarlierPage,
                 didRecoverRestart, syncLoadEarlierDropped,
                 concurrentHydrationRequests, restartLoopOrStaleTurns>>

\* Microtask pending.finally() runs and clears task = undefined
FinallyClearsTask ==
  /\ taskStillHeldDuringReadyHook
  /\ taskStillHeldDuringReadyHook' = FALSE
  /\ UNCHANGED <<status, hasEarlier, hasStaleTurns, disposed, inFlightCount,
                 restartRecoveryInFlight, didLoadEarlierPage, didRecoverRestart,
                 didDisposeSafely, syncLoadEarlierDropped, concurrentHydrationRequests,
                 restartLoopOrStaleTurns, publishedAfterDispose>>

\* AH-4: Synchronous loadEarlier() triggered immediately inside onChange(ready) (e.g. flushSync scroll observer)
LoadEarlierFromReady ==
  /\ ~disposed
  /\ status = "ready"
  /\ hasEarlier
  /\ inFlightCount = 0
  /\ IF taskStillHeldDuringReadyHook
       THEN \* task !== undefined -> returns finished page-1 promise without fetching page 2!
            /\ syncLoadEarlierDropped' = TRUE
            /\ UNCHANGED <<status, inFlightCount, didLoadEarlierPage>>
       ELSE /\ status' = "loading"
            /\ inFlightCount' = 1
            /\ didLoadEarlierPage' = TRUE
            /\ UNCHANGED syncLoadEarlierDropped
  /\ UNCHANGED <<hasEarlier, hasStaleTurns, disposed, taskStillHeldDuringReadyHook,
                 restartRecoveryInFlight, didRecoverRestart, didDisposeSafely,
                 concurrentHydrationRequests, restartLoopOrStaleTurns, publishedAfterDispose>>

\* readPage returns status="restart-required" -> clears turns and triggers single cursor=null retry
ReadPageRestartRequired ==
  /\ ~disposed
  /\ status = "loading"
  /\ inFlightCount = 1
  /\ ~restartRecoveryInFlight
  /\ IF RestartRequiredClearsAndLimitsRetry
       THEN /\ hasStaleTurns' = FALSE
            /\ hasEarlier' = FALSE
            /\ restartRecoveryInFlight' = TRUE
            /\ UNCHANGED restartLoopOrStaleTurns
       ELSE /\ restartRecoveryInFlight' = TRUE
            /\ restartLoopOrStaleTurns' = TRUE
            /\ UNCHANGED <<hasStaleTurns, hasEarlier>>
  /\ UNCHANGED <<status, disposed, inFlightCount, taskStillHeldDuringReadyHook,
                 didLoadEarlierPage, didRecoverRestart, didDisposeSafely,
                 syncLoadEarlierDropped, concurrentHydrationRequests, publishedAfterDispose>>

\* Second readPage after restart-required resolves cleanly with newest page
RestartRecoveryResolvesPage ==
  /\ ~disposed
  /\ status = "loading"
  /\ inFlightCount = 1
  /\ restartRecoveryInFlight
  /\ status' = "ready"
  /\ hasEarlier' = FALSE
  /\ hasStaleTurns' = FALSE
  /\ inFlightCount' = 0
  /\ restartRecoveryInFlight' = FALSE
  /\ didRecoverRestart' = TRUE
  /\ taskStillHeldDuringReadyHook' = ~HydratorClearsTaskBeforePublishingReady
  /\ UNCHANGED <<disposed, didLoadEarlierPage, didDisposeSafely,
                 syncLoadEarlierDropped, concurrentHydrationRequests,
                 restartLoopOrStaleTurns, publishedAfterDispose>>

\* Second readPage after restart-required STILL returns restart-required -> must fail without looping
RestartRecoverySecondRestart ==
  /\ ~disposed
  /\ status = "loading"
  /\ inFlightCount = 1
  /\ restartRecoveryInFlight
  /\ IF RestartRequiredClearsAndLimitsRetry
       THEN /\ status' = "failed"
            /\ inFlightCount' = 0
            /\ restartRecoveryInFlight' = FALSE
            /\ UNCHANGED restartLoopOrStaleTurns
       ELSE /\ restartLoopOrStaleTurns' = TRUE
            /\ UNCHANGED <<status, inFlightCount, restartRecoveryInFlight>>
  /\ UNCHANGED <<hasEarlier, hasStaleTurns, disposed, taskStillHeldDuringReadyHook,
                 didLoadEarlierPage, didRecoverRestart, didDisposeSafely,
                 syncLoadEarlierDropped, concurrentHydrationRequests, publishedAfterDispose>>

\* Hydrator is disposed while a readPage is in flight
DisposeHydrator ==
  /\ ~disposed
  /\ status = "loading"
  /\ inFlightCount = 1
  /\ disposed' = TRUE
  /\ UNCHANGED <<status, hasEarlier, hasStaleTurns, inFlightCount,
                 taskStillHeldDuringReadyHook, restartRecoveryInFlight,
                 didLoadEarlierPage, didRecoverRestart, didDisposeSafely,
                 syncLoadEarlierDropped, concurrentHydrationRequests,
                 restartLoopOrStaleTurns, publishedAfterDispose>>

Next ==
  \/ StartInitialLoad
  \/ ConcurrentLoadAttempt
  \/ ReadPageResolvesWithMore
  \/ FinallyClearsTask
  \/ LoadEarlierFromReady
  \/ ReadPageRestartRequired
  \/ RestartRecoveryResolvesPage
  \/ RestartRecoverySecondRestart
  \/ DisposeHydrator

Spec == Init /\ [][Next]_vars

\* --- Holding invariants ---
AtMostOneHydrationRequestInFlight == ~concurrentHydrationRequests
RestartRequiredNeverLoopsOrKeepsStaleTurns == ~restartLoopOrStaleTurns
DisposedHydratorNeverPublishes == ~publishedAfterDispose

\* --- Finding invariant ---
SyncLoadEarlierOnReadyStartsNextPage == ~syncLoadEarlierDropped

\* --- Witness invariants ---
WitnessLoadEarlierPage == ~didLoadEarlierPage
WitnessRecoverRestart == ~didRecoverRestart
WitnessDisposeSafely == ~didDisposeSafely
=============================================================================
