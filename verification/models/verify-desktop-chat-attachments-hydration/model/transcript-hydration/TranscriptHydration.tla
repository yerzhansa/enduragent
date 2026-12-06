------------------------- MODULE TranscriptHydration -------------------------
(*
 * Desktop Chat timeline pagination, restart-required recovery, disposal gating,
 * superseding loads (reload() / loadWindow()), and synchronous loadEarlier()
 * handoff during onChange(ready).
 *
 * Mirrors:
 *   apps/desktop-renderer/src/chat/hydration.ts
 *     - createTranscriptHydrator(): start(), loadEarlier(), loadLater(), loadNewer(),
 *       loadWindow(), reload(), retry(), dispose(), load()
 *   loadEarlier(), loadLater(), loadNewer() and retry() all go through load() and its
 *   task guard, so they share the ConcurrentLoadAttempt and LoadEarlierFromReady steps.
 *   reload() and loadWindow() bump generation and clear task, so the readPage already
 *   in flight becomes superseded (SupersedeLoad) and must not publish when it settles.
 *)
EXTENDS Naturals

CONSTANTS
  HydratorClearsTaskBeforePublishingReady, \* Finding AH-4 (FALSE in current code)
  HydratorGuardsConcurrentLoad,            \* Holding guard 1 (TRUE in current code)
  RestartRequiredClearsAndLimitsRetry,     \* Holding guard 2 (TRUE in current code)
  HydratorChecksDisposedBeforePublish,     \* Holding guard 3 (TRUE in current code)
  HydratorChecksGenerationBeforePublish    \* Holding guard 4 (TRUE in current code)

VARIABLES
  status,                       \* "idle" | "loading" | "ready" | "failed"
  hasEarlier,                   \* BOOLEAN: !snapshot.reachedStart
  hasStaleTurns,                \* BOOLEAN: items from an earlier page or window are shown
  disposed,                     \* BOOLEAN: dispose() was called
  inFlightCount,                \* 0..2: current-generation readPage calls
  staleInFlight,                \* BOOLEAN: a readPage superseded by reload()/loadWindow() is pending
  taskStillHeldDuringReadyHook, \* BOOLEAN: applyPage published ready BEFORE pending.finally cleared task
  restartRecoveryInFlight,      \* BOOLEAN: inside the single restart-required retry (LATEST anchor)
  didLoadEarlierPage,           \* BOOLEAN: witness for clean page-2 loadEarlier
  didRecoverRestart,            \* BOOLEAN: witness for clean restart-required recovery
  didDisposeSafely,             \* BOOLEAN: witness for clean dispose during load
  didSupersedeSafely,           \* BOOLEAN: witness for a superseded readPage settling silently
  syncLoadEarlierDropped,       \* BOOLEAN: AH-4 violated
  concurrentHydrationRequests,  \* BOOLEAN: holding guard 1 violated
  restartLoopOrStaleTurns,      \* BOOLEAN: holding guard 2 violated
  publishedAfterDispose,        \* BOOLEAN: holding guard 3 violated
  publishedStalePage            \* BOOLEAN: holding guard 4 violated

vars == <<
  status, hasEarlier, hasStaleTurns, disposed, inFlightCount, staleInFlight,
  taskStillHeldDuringReadyHook, restartRecoveryInFlight,
  didLoadEarlierPage, didRecoverRestart, didDisposeSafely, didSupersedeSafely,
  syncLoadEarlierDropped, concurrentHydrationRequests,
  restartLoopOrStaleTurns, publishedAfterDispose, publishedStalePage
>>

TypeOK ==
  /\ status \in {"idle", "loading", "ready", "failed"}
  /\ hasEarlier \in BOOLEAN
  /\ hasStaleTurns \in BOOLEAN
  /\ disposed \in BOOLEAN
  /\ inFlightCount \in 0..2
  /\ staleInFlight \in BOOLEAN
  /\ taskStillHeldDuringReadyHook \in BOOLEAN
  /\ restartRecoveryInFlight \in BOOLEAN
  /\ didLoadEarlierPage \in BOOLEAN
  /\ didRecoverRestart \in BOOLEAN
  /\ didDisposeSafely \in BOOLEAN
  /\ didSupersedeSafely \in BOOLEAN
  /\ syncLoadEarlierDropped \in BOOLEAN
  /\ concurrentHydrationRequests \in BOOLEAN
  /\ restartLoopOrStaleTurns \in BOOLEAN
  /\ publishedAfterDispose \in BOOLEAN
  /\ publishedStalePage \in BOOLEAN

Init ==
  /\ status = "idle"
  /\ hasEarlier = FALSE
  /\ hasStaleTurns = FALSE
  /\ disposed = FALSE
  /\ inFlightCount = 0
  /\ staleInFlight = FALSE
  /\ taskStillHeldDuringReadyHook = FALSE
  /\ restartRecoveryInFlight = FALSE
  /\ didLoadEarlierPage = FALSE
  /\ didRecoverRestart = FALSE
  /\ didDisposeSafely = FALSE
  /\ didSupersedeSafely = FALSE
  /\ syncLoadEarlierDropped = FALSE
  /\ concurrentHydrationRequests = FALSE
  /\ restartLoopOrStaleTurns = FALSE
  /\ publishedAfterDispose = FALSE
  /\ publishedStalePage = FALSE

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
                 restartLoopOrStaleTurns, publishedAfterDispose,
                 staleInFlight, didSupersedeSafely, publishedStalePage>>

\* Concurrent loadEarlier()/loadLater()/loadNewer()/retry() while readPage is already in flight (holding guard 1)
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
                 publishedAfterDispose,
                 staleInFlight, didSupersedeSafely, publishedStalePage>>

\* readPage resolves with status="page" and reachedStart = false; applyPage publishes "ready"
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
                 concurrentHydrationRequests, restartLoopOrStaleTurns,
                 staleInFlight, didSupersedeSafely, publishedStalePage>>

\* Microtask pending.finally() runs and clears task = undefined
FinallyClearsTask ==
  /\ taskStillHeldDuringReadyHook
  /\ taskStillHeldDuringReadyHook' = FALSE
  /\ UNCHANGED <<status, hasEarlier, hasStaleTurns, disposed, inFlightCount,
                 restartRecoveryInFlight, didLoadEarlierPage, didRecoverRestart,
                 didDisposeSafely, syncLoadEarlierDropped, concurrentHydrationRequests,
                 restartLoopOrStaleTurns, publishedAfterDispose,
                 staleInFlight, didSupersedeSafely, publishedStalePage>>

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
                 concurrentHydrationRequests, restartLoopOrStaleTurns, publishedAfterDispose,
                 staleInFlight, didSupersedeSafely, publishedStalePage>>

\* readPage returns status="restart-required" -> clears items and triggers a single LATEST-anchor retry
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
                 syncLoadEarlierDropped, concurrentHydrationRequests, publishedAfterDispose,
                 staleInFlight, didSupersedeSafely, publishedStalePage>>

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
                 restartLoopOrStaleTurns, publishedAfterDispose,
                 staleInFlight, didSupersedeSafely, publishedStalePage>>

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
                 syncLoadEarlierDropped, concurrentHydrationRequests, publishedAfterDispose,
                 staleInFlight, didSupersedeSafely, publishedStalePage>>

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
                 restartLoopOrStaleTurns, publishedAfterDispose,
                 staleInFlight, didSupersedeSafely, publishedStalePage>>

\* reload() or loadWindow(anchor) while a readPage is in flight: generation += 1 and
\* task = undefined, then load() starts a fresh current readPage. The earlier readPage
\* is still pending but no longer current.
SupersedeLoad ==
  /\ ~disposed
  /\ status = "loading"
  /\ inFlightCount = 1
  /\ ~staleInFlight
  /\ staleInFlight' = TRUE
  /\ restartRecoveryInFlight' = FALSE
  /\ UNCHANGED <<status, hasEarlier, hasStaleTurns, disposed, inFlightCount,
                 taskStillHeldDuringReadyHook, didLoadEarlierPage, didRecoverRestart,
                 didDisposeSafely, didSupersedeSafely, syncLoadEarlierDropped,
                 concurrentHydrationRequests, restartLoopOrStaleTurns,
                 publishedAfterDispose, publishedStalePage>>

\* The superseded readPage settles. load() publishes only if current() still holds:
\* !disposed && loadGeneration === generation.
SupersededReadPageSettles ==
  /\ staleInFlight
  /\ staleInFlight' = FALSE
  /\ IF HydratorChecksGenerationBeforePublish \/ (disposed /\ HydratorChecksDisposedBeforePublish)
       THEN /\ didSupersedeSafely' = TRUE
            /\ UNCHANGED <<status, hasStaleTurns, publishedAfterDispose, publishedStalePage>>
       ELSE /\ status' = "ready"
            /\ hasStaleTurns' = TRUE
            /\ publishedStalePage' = TRUE
            /\ publishedAfterDispose' = (publishedAfterDispose \/ disposed)
            /\ UNCHANGED didSupersedeSafely
  /\ UNCHANGED <<hasEarlier, disposed, inFlightCount, taskStillHeldDuringReadyHook,
                 restartRecoveryInFlight, didLoadEarlierPage, didRecoverRestart,
                 didDisposeSafely, syncLoadEarlierDropped, concurrentHydrationRequests,
                 restartLoopOrStaleTurns>>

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
  \/ SupersedeLoad
  \/ SupersededReadPageSettles

Spec == Init /\ [][Next]_vars

\* --- Holding invariants ---
AtMostOneHydrationRequestInFlight == ~concurrentHydrationRequests
RestartRequiredNeverLoopsOrKeepsStaleTurns == ~restartLoopOrStaleTurns
DisposedHydratorNeverPublishes == ~publishedAfterDispose
SupersededLoadNeverPublishes == ~publishedStalePage

\* --- Finding invariant ---
SyncLoadEarlierOnReadyStartsNextPage == ~syncLoadEarlierDropped

\* --- Witness invariants ---
WitnessLoadEarlierPage == ~didLoadEarlierPage
WitnessRecoverRestart == ~didRecoverRestart
WitnessDisposeSafely == ~didDisposeSafely
WitnessSupersedeSafely == ~didSupersedeSafely
=============================================================================
