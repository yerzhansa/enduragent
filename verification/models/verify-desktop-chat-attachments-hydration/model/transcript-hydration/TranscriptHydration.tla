------------------------- MODULE TranscriptHydration -------------------------
(*
 * Desktop Chat timeline hydration after ADR-0093: single-flight load(),
 * restart-required recovery, disposal gating, generation superseding by
 * reload()/loadWindow(), the quiet loadNewer() poll, and the synchronous
 * loadEarlier() handoff during onChange(ready).
 *
 * Mirrors:
 *   apps/desktop-renderer/src/chat/hydration.ts
 *     - createTranscriptHydrator(): load(), start(), loadEarlier(), loadNewer(),
 *       reload(), loadWindow(), dispose()
 *   apps/desktop-renderer/src/page-wiring.ts
 *     - startCoachCards(): loadNewer() on opening the Coach page and every 15 s
 *
 * "Athlete" reads publish status "loading" before readPage (start, loadEarlier,
 * loadLater, retry, reload, loadWindow). The loadNewer() poll is quiet: it holds
 * the same task handle but publishes nothing unless it finds new entries.
 *)
EXTENDS Naturals

CONSTANTS
  HydratorClearsTaskBeforePublishingReady,       \* Holding guard, fixed AH-4 (TRUE in current code)
  HydratorGuardsConcurrentLoad,                  \* Holding guard (TRUE in current code)
  RestartRequiredClearsAndLimitsRetry,           \* Holding guard (TRUE in current code)
  HydratorChecksDisposedBeforePublish,           \* Holding guard (TRUE in current code)
  HydratorChecksGenerationBeforePublish,         \* Holding guard (TRUE in current code)
  HydratorKeepsAthleteLoadsOutOfBackgroundPoll   \* Holding guard, fixed AH-5 (TRUE in current code)

VARIABLES
  status,                       \* "idle" | "loading" | "ready" | "failed"
  hasEarlier,                   \* BOOLEAN: !snapshot.reachedStart
  hasStaleTurns,                \* BOOLEAN: entries from before a restart-required page exist
  disposed,                     \* BOOLEAN: dispose() was called
  inFlight,                     \* 0..2: current-generation readPage calls
  quietTask,                    \* BOOLEAN: the current read is a quiet loadNewer() poll
  supersededInFlight,           \* BOOLEAN: a read from an older generation is still in flight
  taskStillHeldDuringReadyHook, \* BOOLEAN: applyPage published BEFORE pending.finally cleared task
  restartRecoveryInFlight,      \* BOOLEAN: inside the single latest-anchor recovery read
  earlierAbsorbed,              \* BOOLEAN: athlete loadEarlier() returned the poll's task
  earlierWaiting,               \* BOOLEAN: (fixed variant) athlete loadEarlier() waits for the poll
  didPoll,                      \* BOOLEAN: a loadNewer() poll has started
  didLoadEarlierPage,           \* witness: a clean earlier-page read
  didRecoverRestart,            \* witness: a clean restart-required recovery
  didDisposeSafely,             \* witness: dispose during load never publishes
  didDropSuperseded,            \* witness: a superseded read settles silently
  didLoadEarlierAfterPoll,      \* witness: an earlier-page read after a poll
  syncLoadEarlierDropped,       \* AH-4 violated
  concurrentHydrationRequests,  \* single-flight guard violated
  restartLoopOrStaleTurns,      \* restart guard violated
  publishedAfterDispose,        \* disposal guard violated
  publishedSupersededRead,      \* generation guard violated
  earlierLostToPoll             \* AH-5 violated

vars == <<
  status, hasEarlier, hasStaleTurns, disposed, inFlight, quietTask,
  supersededInFlight, taskStillHeldDuringReadyHook, restartRecoveryInFlight,
  earlierAbsorbed, earlierWaiting, didPoll,
  didLoadEarlierPage, didRecoverRestart, didDisposeSafely, didDropSuperseded,
  didLoadEarlierAfterPoll,
  syncLoadEarlierDropped, concurrentHydrationRequests, restartLoopOrStaleTurns,
  publishedAfterDispose, publishedSupersededRead, earlierLostToPoll
>>

witnesses == <<didLoadEarlierPage, didRecoverRestart, didDisposeSafely,
               didDropSuperseded, didLoadEarlierAfterPoll>>
violations == <<syncLoadEarlierDropped, concurrentHydrationRequests,
                restartLoopOrStaleTurns, publishedAfterDispose,
                publishedSupersededRead, earlierLostToPoll>>
pollVars == <<quietTask, earlierAbsorbed, earlierWaiting, didPoll>>

TypeOK ==
  /\ status \in {"idle", "loading", "ready", "failed"}
  /\ hasEarlier \in BOOLEAN
  /\ hasStaleTurns \in BOOLEAN
  /\ disposed \in BOOLEAN
  /\ inFlight \in 0..2
  /\ quietTask \in BOOLEAN
  /\ supersededInFlight \in BOOLEAN
  /\ taskStillHeldDuringReadyHook \in BOOLEAN
  /\ restartRecoveryInFlight \in BOOLEAN
  /\ earlierAbsorbed \in BOOLEAN
  /\ earlierWaiting \in BOOLEAN
  /\ didPoll \in BOOLEAN
  /\ didLoadEarlierPage \in BOOLEAN
  /\ didRecoverRestart \in BOOLEAN
  /\ didDisposeSafely \in BOOLEAN
  /\ didDropSuperseded \in BOOLEAN
  /\ didLoadEarlierAfterPoll \in BOOLEAN
  /\ syncLoadEarlierDropped \in BOOLEAN
  /\ concurrentHydrationRequests \in BOOLEAN
  /\ restartLoopOrStaleTurns \in BOOLEAN
  /\ publishedAfterDispose \in BOOLEAN
  /\ publishedSupersededRead \in BOOLEAN
  /\ earlierLostToPoll \in BOOLEAN

Init ==
  /\ status = "idle"
  /\ hasEarlier = FALSE
  /\ hasStaleTurns = FALSE
  /\ disposed = FALSE
  /\ inFlight = 0
  /\ quietTask = FALSE
  /\ supersededInFlight = FALSE
  /\ taskStillHeldDuringReadyHook = FALSE
  /\ restartRecoveryInFlight = FALSE
  /\ earlierAbsorbed = FALSE
  /\ earlierWaiting = FALSE
  /\ didPoll = FALSE
  /\ didLoadEarlierPage = FALSE
  /\ didRecoverRestart = FALSE
  /\ didDisposeSafely = FALSE
  /\ didDropSuperseded = FALSE
  /\ didLoadEarlierAfterPoll = FALSE
  /\ syncLoadEarlierDropped = FALSE
  /\ concurrentHydrationRequests = FALSE
  /\ restartLoopOrStaleTurns = FALSE
  /\ publishedAfterDispose = FALSE
  /\ publishedSupersededRead = FALSE
  /\ earlierLostToPoll = FALSE

\* start(): load(LATEST) publishes "loading" and reads the newest page.
StartInitialLoad ==
  /\ ~disposed
  /\ status = "idle"
  /\ inFlight = 0
  /\ status' = "loading"
  /\ inFlight' = 1
  /\ UNCHANGED <<hasEarlier, hasStaleTurns, disposed, supersededInFlight,
                 taskStillHeldDuringReadyHook, restartRecoveryInFlight,
                 pollVars, witnesses, violations>>

\* A second athlete load() (loadEarlier, loadLater, retry) while an athlete read is in flight.
\* With the guard, load() returns the existing task and starts no read.
ConcurrentLoadAttempt ==
  /\ ~disposed
  /\ status = "loading"
  /\ inFlight = 1
  /\ ~quietTask
  /\ ~HydratorGuardsConcurrentLoad
  /\ inFlight' = 2
  /\ concurrentHydrationRequests' = TRUE
  /\ UNCHANGED <<status, hasEarlier, hasStaleTurns, disposed, supersededInFlight,
                 taskStillHeldDuringReadyHook, restartRecoveryInFlight, pollVars,
                 witnesses, syncLoadEarlierDropped, restartLoopOrStaleTurns,
                 publishedAfterDispose, publishedSupersededRead, earlierLostToPoll>>

\* A current-generation athlete read resolves with status "page"; applyPage() publishes "ready".
ReadPageResolvesWithMore ==
  /\ status = "loading"
  /\ inFlight > 0
  /\ ~quietTask
  /\ ~restartRecoveryInFlight
  /\ inFlight' = inFlight - 1
  /\ IF disposed
       THEN IF HydratorChecksDisposedBeforePublish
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
            /\ taskStillHeldDuringReadyHook' = ~HydratorClearsTaskBeforePublishingReady
            /\ UNCHANGED <<didDisposeSafely, publishedAfterDispose>>
  /\ UNCHANGED <<disposed, supersededInFlight, restartRecoveryInFlight, pollVars,
                 didLoadEarlierPage, didRecoverRestart, didDropSuperseded,
                 didLoadEarlierAfterPoll, syncLoadEarlierDropped,
                 concurrentHydrationRequests, restartLoopOrStaleTurns,
                 publishedSupersededRead, earlierLostToPoll>>

\* The microtask pending.finally() runs and clears task = undefined.
FinallyClearsTask ==
  /\ taskStillHeldDuringReadyHook
  /\ taskStillHeldDuringReadyHook' = FALSE
  /\ UNCHANGED <<status, hasEarlier, hasStaleTurns, disposed, inFlight,
                 supersededInFlight, restartRecoveryInFlight, pollVars,
                 witnesses, violations>>

\* loadEarlier() with nothing in flight. AH-4: a call made synchronously inside
\* onChange(ready) still finds the finished task and returns it without reading.
LoadEarlierFromReady ==
  /\ ~disposed
  /\ status = "ready"
  /\ hasEarlier
  /\ inFlight = 0
  /\ IF taskStillHeldDuringReadyHook
       THEN /\ syncLoadEarlierDropped' = TRUE
            /\ UNCHANGED <<status, inFlight, didLoadEarlierPage, didLoadEarlierAfterPoll>>
       ELSE /\ status' = "loading"
            /\ inFlight' = 1
            /\ didLoadEarlierPage' = TRUE
            /\ didLoadEarlierAfterPoll' = (didLoadEarlierAfterPoll \/ didPoll)
            /\ UNCHANGED syncLoadEarlierDropped
  /\ UNCHANGED <<hasEarlier, hasStaleTurns, disposed, supersededInFlight,
                 taskStillHeldDuringReadyHook, restartRecoveryInFlight, pollVars,
                 didRecoverRestart, didDisposeSafely, didDropSuperseded,
                 concurrentHydrationRequests, restartLoopOrStaleTurns,
                 publishedAfterDispose, publishedSupersededRead, earlierLostToPoll>>

\* readPage returns "restart-required": publish change "clear", then one latest-anchor read.
ReadPageRestartRequired ==
  /\ ~disposed
  /\ status = "loading"
  /\ inFlight = 1
  /\ ~quietTask
  /\ ~restartRecoveryInFlight
  /\ IF RestartRequiredClearsAndLimitsRetry
       THEN /\ hasStaleTurns' = FALSE
            /\ hasEarlier' = FALSE
            /\ restartRecoveryInFlight' = TRUE
            /\ UNCHANGED restartLoopOrStaleTurns
       ELSE /\ restartRecoveryInFlight' = TRUE
            /\ restartLoopOrStaleTurns' = TRUE
            /\ UNCHANGED <<hasStaleTurns, hasEarlier>>
  /\ UNCHANGED <<status, disposed, inFlight, supersededInFlight,
                 taskStillHeldDuringReadyHook, pollVars, witnesses,
                 syncLoadEarlierDropped, concurrentHydrationRequests,
                 publishedAfterDispose, publishedSupersededRead, earlierLostToPoll>>

\* The latest-anchor recovery read returns a page.
RestartRecoveryResolvesPage ==
  /\ ~disposed
  /\ status = "loading"
  /\ inFlight = 1
  /\ restartRecoveryInFlight
  /\ status' = "ready"
  /\ hasEarlier' = FALSE
  /\ hasStaleTurns' = FALSE
  /\ inFlight' = 0
  /\ restartRecoveryInFlight' = FALSE
  /\ didRecoverRestart' = TRUE
  /\ taskStillHeldDuringReadyHook' = ~HydratorClearsTaskBeforePublishingReady
  /\ UNCHANGED <<disposed, supersededInFlight, pollVars, didLoadEarlierPage,
                 didDisposeSafely, didDropSuperseded, didLoadEarlierAfterPoll,
                 violations>>

\* The recovery read returns "restart-required" again: fail(LATEST), no further read.
RestartRecoverySecondRestart ==
  /\ ~disposed
  /\ status = "loading"
  /\ inFlight = 1
  /\ restartRecoveryInFlight
  /\ IF RestartRequiredClearsAndLimitsRetry
       THEN /\ status' = "failed"
            /\ inFlight' = 0
            /\ restartRecoveryInFlight' = FALSE
            /\ UNCHANGED restartLoopOrStaleTurns
       ELSE /\ restartLoopOrStaleTurns' = TRUE
            /\ UNCHANGED <<status, inFlight, restartRecoveryInFlight>>
  /\ UNCHANGED <<hasEarlier, hasStaleTurns, disposed, supersededInFlight,
                 taskStillHeldDuringReadyHook, pollVars, witnesses,
                 syncLoadEarlierDropped, concurrentHydrationRequests,
                 publishedAfterDispose, publishedSupersededRead, earlierLostToPoll>>

\* dispose() while an athlete read is in flight.
DisposeHydrator ==
  /\ ~disposed
  /\ status = "loading"
  /\ inFlight = 1
  /\ disposed' = TRUE
  /\ UNCHANGED <<status, hasEarlier, hasStaleTurns, inFlight, supersededInFlight,
                 taskStillHeldDuringReadyHook, restartRecoveryInFlight, pollVars,
                 witnesses, violations>>

\* reload() (history erased, migration retried) or loadWindow() (search match, date jump):
\* generation += 1; task = undefined; load(...) starts a new read while the old one runs on.
ReloadSupersedesRead ==
  /\ ~disposed
  /\ status # "idle"
  /\ inFlight = 1
  /\ ~supersededInFlight
  /\ supersededInFlight' = TRUE
  /\ status' = "loading"
  /\ quietTask' = FALSE
  /\ earlierAbsorbed' = FALSE
  /\ earlierWaiting' = FALSE
  /\ restartRecoveryInFlight' = FALSE
  /\ taskStillHeldDuringReadyHook' = FALSE
  /\ UNCHANGED <<hasEarlier, hasStaleTurns, disposed, inFlight, didPoll,
                 witnesses, violations>>

\* The superseded read settles. current() compares loadGeneration with generation.
SupersededReadResolves ==
  /\ supersededInFlight
  /\ supersededInFlight' = FALSE
  /\ IF HydratorChecksGenerationBeforePublish
       THEN /\ didDropSuperseded' = TRUE
            /\ UNCHANGED <<status, publishedSupersededRead>>
       ELSE /\ status' = "ready"
            /\ publishedSupersededRead' = TRUE
            /\ UNCHANGED didDropSuperseded
  /\ UNCHANGED <<hasEarlier, hasStaleTurns, disposed, inFlight,
                 taskStillHeldDuringReadyHook, restartRecoveryInFlight, pollVars,
                 didLoadEarlierPage, didRecoverRestart, didDisposeSafely,
                 didLoadEarlierAfterPoll, syncLoadEarlierDropped,
                 concurrentHydrationRequests, restartLoopOrStaleTurns,
                 publishedAfterDispose, earlierLostToPoll>>

\* loadNewer() at the live end (Coach page opened, or the 15 s timer): it waits while
\* task !== undefined, then load({after: newest}, "newer") sets task without publishing.
StartBackgroundPoll ==
  /\ ~disposed
  /\ status = "ready"
  /\ inFlight = 0
  /\ ~taskStillHeldDuringReadyHook
  /\ inFlight' = 1
  /\ quietTask' = TRUE
  /\ didPoll' = TRUE
  /\ UNCHANGED <<status, hasEarlier, hasStaleTurns, disposed, supersededInFlight,
                 taskStillHeldDuringReadyHook, restartRecoveryInFlight,
                 earlierAbsorbed, earlierWaiting, witnesses, violations>>

\* The athlete scrolls to the top (or ChatView's fill effect fires) while the poll holds task.
\* Status is still "ready" because the poll is quiet, so ChatView treats the timeline as loadable.
LoadEarlierDuringPoll ==
  /\ ~disposed
  /\ status = "ready"
  /\ hasEarlier
  /\ inFlight = 1
  /\ quietTask
  /\ ~earlierAbsorbed
  /\ ~earlierWaiting
  /\ IF HydratorKeepsAthleteLoadsOutOfBackgroundPoll
       THEN /\ earlierWaiting' = TRUE
            /\ UNCHANGED earlierAbsorbed
       ELSE /\ earlierAbsorbed' = TRUE
            /\ UNCHANGED earlierWaiting
  /\ UNCHANGED <<status, hasEarlier, hasStaleTurns, disposed, inFlight, quietTask,
                 supersededInFlight, taskStillHeldDuringReadyHook,
                 restartRecoveryInFlight, didPoll, witnesses, violations>>

\* The poll finds no new entries (or fails quietly): applyPage("newer") returns without
\* publishing, so the revision does not change and no ChatView effect runs again.
PollSettlesQuietly ==
  /\ inFlight = 1
  /\ quietTask
  /\ quietTask' = FALSE
  /\ earlierAbsorbed' = FALSE
  /\ earlierLostToPoll' = (earlierLostToPoll \/ earlierAbsorbed)
  /\ IF earlierWaiting
       THEN /\ status' = "loading"
            /\ inFlight' = 1
            /\ earlierWaiting' = FALSE
            /\ didLoadEarlierPage' = TRUE
            /\ didLoadEarlierAfterPoll' = TRUE
       ELSE /\ inFlight' = 0
            /\ UNCHANGED <<status, earlierWaiting, didLoadEarlierPage, didLoadEarlierAfterPoll>>
  /\ UNCHANGED <<hasEarlier, hasStaleTurns, disposed, supersededInFlight,
                 taskStillHeldDuringReadyHook, restartRecoveryInFlight, didPoll,
                 didRecoverRestart, didDisposeSafely, didDropSuperseded,
                 syncLoadEarlierDropped, concurrentHydrationRequests,
                 restartLoopOrStaleTurns, publishedAfterDispose, publishedSupersededRead>>

\* The poll finds new entries and publishes change "append" with a new revision, which
\* gives ChatView's effects another chance to call loadEarlier().
PollPublishesNewEntries ==
  /\ ~disposed
  /\ inFlight = 1
  /\ quietTask
  /\ quietTask' = FALSE
  /\ earlierAbsorbed' = FALSE
  /\ IF earlierWaiting
       THEN /\ status' = "loading"
            /\ inFlight' = 1
            /\ earlierWaiting' = FALSE
            /\ didLoadEarlierPage' = TRUE
            /\ didLoadEarlierAfterPoll' = TRUE
            /\ UNCHANGED taskStillHeldDuringReadyHook
       ELSE /\ inFlight' = 0
            /\ taskStillHeldDuringReadyHook' = ~HydratorClearsTaskBeforePublishingReady
            /\ UNCHANGED <<status, earlierWaiting, didLoadEarlierPage, didLoadEarlierAfterPoll>>
  /\ UNCHANGED <<hasEarlier, hasStaleTurns, disposed, supersededInFlight,
                 restartRecoveryInFlight, didPoll, didRecoverRestart, didDisposeSafely,
                 didDropSuperseded, violations>>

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
  \/ ReloadSupersedesRead
  \/ SupersededReadResolves
  \/ StartBackgroundPoll
  \/ LoadEarlierDuringPoll
  \/ PollSettlesQuietly
  \/ PollPublishesNewEntries

Spec == Init /\ [][Next]_vars

\* --- Holding invariants ---
AtMostOneCurrentHydrationRequestInFlight == ~concurrentHydrationRequests
SupersededReadNeverPublishes == ~publishedSupersededRead
RestartRequiredNeverLoopsOrKeepsStaleTurns == ~restartLoopOrStaleTurns
DisposedHydratorNeverPublishes == ~publishedAfterDispose
\* Fixed AH-4 (release() frees task before the final publish) and AH-5 (loadEarlier()
\* waits for the quiet poll, then reads, unless reload()/loadWindow() superseded it).
SyncLoadEarlierOnReadyStartsNextPage == ~syncLoadEarlierDropped
AthleteLoadEarlierNeverLostToBackgroundPoll == ~earlierLostToPoll

\* --- Witness invariants ---
WitnessLoadEarlierPage == ~didLoadEarlierPage
WitnessRecoverRestart == ~didRecoverRestart
WitnessDisposeSafely == ~didDisposeSafely
WitnessDropSuperseded == ~didDropSuperseded
WitnessLoadEarlierAfterPoll == ~didLoadEarlierAfterPoll
=============================================================================
