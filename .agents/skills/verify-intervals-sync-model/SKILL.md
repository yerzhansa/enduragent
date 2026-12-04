---
name: verify-intervals-sync-model
description: Model-check the desktop window's shared coach connection, the intervals.icu sync, the stored intervals.icu sign-in and Disconnect, and rides deleted on intervals.icu leaving the app, with TLA+. Use before and after any change to the coach client, the window's connection provider, the sync coordinator (quiet syncs included), the Activity review ride-detail controller, the Training refresh, the coach's window lane, configureRuntime, how main applies and clears the intervals.icu sign-in, the reference capture's activity inventory and window reconcile, ride retirement, or the store's global replan.
---

# Verify the intervals.icu sync model

Two TLA+ models. `model/CoachConnection.tla` covers the desktop window's one shared connection to the coach, the calls that ride on it, the coach's sync windows, and the stored intervals.icu sign-in. `model/RideRetirement.tla` covers rides deleted on intervals.icu leaving the app: the sync's list of the window's activities, the reconcile that asks intervals.icu about the rides the list no longer has, a capped number each sync, and retires only the rides it answers are not found, and every later rebuild of the store. TLC checks every order of those steps within the bounds below. Tests check the orders someone wrote down.

Sync commit: `4376fde1`. The model was last confirmed against the code at that commit. `references/coverage.json` holds the same commit and a fingerprint of every function the model describes.

## When to run it

Run the check when a change touches any file in the coverage table below. You can also just run it: it exits 3 (STALE) and lists each covered function that changed since the sync commit.

## Run

From the repository root:

```bash
node .agents/skills/verify-intervals-sync-model/scripts/check.ts
```

- It needs Node 24 or newer and a Java runtime. It finds Java through `JAVA`, then `JAVA_HOME`, then `java` on `PATH`. If none works, install one (`brew install --cask temurin`) or set `JAVA`.
- The first run downloads TLC 1.7.4 (`tla2tools.jar`) from the TLA+ GitHub release, checks its SHA-256, and caches it in `~/.cache/enduragent/`.
- A full run takes about three minutes.
- `--trace <Rule>` checks one rule and prints every variable that changes at each step.

What it does:

1. Reads the facts from the code (each model's CONSTANTS) with the patterns in `scripts/facts.ts`, and prints them. Facts read code only, never comments.
2. For each model in turn, runs TLC once on every rule whose facts say it holds, with `TypeOK`. Steps 3 to 5 also run per model.
3. Runs TLC on each rule that has a known cause, and prints its shortest counterexample.
4. Runs TLC once with every known cause removed. Each open rule must then hold. A break here is a new path or a modeled fix that does not work.
5. Runs each rule's witness, which must fail (the rule's premise is reachable), and each rule with its break flags (`breakWith`), which must fail (the rule can fail).
6. Compares every covered function with its fingerprint.

## The rules

| Rule | Plain rule | Harm when it breaks | Issue |
|---|---|---|---|
| `OneCallsCancelNeverFailsAnother` | One call's cancel or timeout never fails another call on the window's connection. | Clicking another ride while its analysis loads shows a running sync as interrupted, cuts off a coach reply, and can fail the Training refresh. | #411 |
| `WindowCatchesUpAfterReconnect` | Once nothing runs by itself, the sidebar shows the coach's last sync result for the window and Training is not older than it. A quiet sync's failure leaves the sidebar as it was. | The sidebar keeps "Connection interrupted" and Training stays old until Try again. After an FTP confirm, the sidebar and Training stay on their pre-sync state until Sync now. | #413, #426 |
| `NetworkRefusalIsRetried` | A stored sign-in refused for a network reason has a retry scheduled, and once nothing runs by itself with the network up it is no longer refused. | After an offline launch intervals.icu stays off all session. | #410 |
| `EmptySyncNeverShownAsSuccess` | While a sign-in is saved, a sync that fetched nothing from intervals.icu is never shown as a success. | Sync now turns green while nothing was fetched. | #410 |
| `DisconnectRevokesOrRefusesClearly` | Disconnect ends with the sign-in removed (revoked, or a plain message that it could not be revoked offline) or a clear refusal (as while a coach reply runs), inside its deadline. | "Could not be reconciled" after 30 s, Settings locked, the token kept. | #412 |
| `DeletedRideLeavesAfterFullSync` (RideRetirement) | Once a sync has fully fetched a list of the window, and intervals.icu answered not found for each ride deleted from that window, none of them is shown, and none shows a verdict or a note unless its file came back as a new upload. A ride the sync did not ask about leaves with a later sync that does. | A deleted ride stays on Calendar, Activity review and in the coach's history, or its verdict and note stay in view. | D10 |
| `ReviewIsNeverLost` (RideRetirement) | A verdict or note is deleted only with a ride intervals.icu no longer has in any upload: a wrong answer only hides it. | A ride hidden by a wrong answer from intervals.icu comes back without its verdict and note. | D10 |
| `AnsweredRideIsNotRetired` (RideRetirement) | Once an import has stored an answer from intervals.icu, no ride it carried stays retired. | A ride hidden by a wrong not-found answer stays hidden although intervals.icu lists it again. | D10 |
| `RideOnIntervalsIsNeverRetired` (RideRetirement) | A ride intervals.icu still has never leaves the app: not after a list that leaves it out, and not after its date moved out of the window. The one exception is intervals.icu itself answering that it is not found. | A ride the athlete still has on intervals.icu disappears from Calendar, Activity review and the coach's history. | D10 |
| `RetiredOnlyOnNotFound` (RideRetirement) | A ride leaves only after intervals.icu answered that it is not found: a failed request, a timeout, an error or any other answer retires nothing. | A sync that cannot reach intervals.icu, or gets an odd answer, hides rides the athlete still has. | D10 |
| `PartialListRetiresNothing` (RideRetirement) | A list with rows that carry no id retires nothing. | A ride still on intervals.icu disappears after a bad answer. | D10 |
| `ReconcileStaysInItsWindow` (RideRetirement) | A reconcile retires only rides whose stored date is inside its window. | Every ride older than 84 days disappears. | D10 |
| `ChecksStayCapped` (RideRetirement) | One sync asks intervals.icu about at most a fixed number of the rides its list left out (1 in the model, `MAX_ACTIVITY_CHECKS` = 8 in the code); the rest wait for a later sync. | A list that wrongly leaves out many rides makes one sync send a request for each, using the sync's requests and the athlete's intervals.icu rate limit. | D10 |
| `FailedCaptureRetiresNothing` (RideRetirement) | A capture whose store steps fail partway retires nothing. | A sync that fails after its reconcile hides rides and never stores the answer that would bring them back. | D10 |
| `ReuploadKeepsReview` (RideRetirement) | A deleted ride's verdict and note show on its file uploaded again between syncs, before a sync retired the deleted ride. | Deleting a ride and uploading its file again hides the verdict and note. | D10 |

D10 is the operator's decision that rides deleted on intervals.icu leave the app with their verdicts and notes. Before it, nothing retired a ride: `DeletedRideLeavesAfterFullSync` breaks with `ReconcilesWindow = FALSE`, which is the code before the fix. Before a ride retires, the sync asks intervals.icu about it (`GET /activity/{id}`) and retires it only when the answer is 404 with `Activity <id> not found` for that id. A ride it still has, as after a date move, is stored again on its new date. A retired ride's verdict and note leave the app's view with it, but stay in the store aside (`parked_ride_review`), because intervals.icu gives the same 404 for an id that never existed, so a not-found answer cannot be told apart from an id this key cannot see. A ride dated before the window (84 days) stays, by design: the sync never lists that far back, so it cannot tell a deleted old ride from a kept one.

An earlier version of this model had `EmptyListRetiresNothing`: an empty list, or one that would retire at least 4 rides and more than half of the window, retired nothing. The orchestrator removed both guards in D10's sixth review, because they kept a real deletion of every ride, or of most of the window, in the app forever. `RetiredOnlyOnNotFound` now carries that safety: a list that wrongly leaves rides out costs at most `MAX_ACTIVITY_CHECKS` GETs a sync (`ChecksStayCapped`) and retires only the rides intervals.icu answers are not found.

A quiet sync is the one Activity review starts after an FTP confirm (`request({ quiet: true })`, PR 1268). On any failure but a protocol fault it puts back what the sidebar showed before it, by design (`training-sync.test.ts` "keeps a quiet sync's failure out of view"). So `WindowCatchesUpAfterReconnect` expects that earlier sidebar for a quiet sync the coach failed (`ExpectedSidebar`), and the coach's result in every other case. Its Training half is the same for every sync. This follows the code's spec. It is not a weaker rule.

`EmptySyncNeverShownAsSuccess` applies while a sign-in is saved. With no saved sign-in, a keyless sync is local processing and the window says so. That follows issue 410's fix line and `training-sync.test.ts`. It is not a weaker rule. The app shows "Local training-data processing completed." both for a fetch that found nothing new and for a sync with no key; the model keeps the two apart by cause, and `model/statechart-view.ts` labels them that way.

## Read the result

Each rule prints one of these:

- `holds`: no cause is present and TLC found no break.
- `BREAKS (issue N: ...)`: a known, open finding. The steps under it are TLC's shortest path, in the code's words. Exit stays 0 while the fixed configuration (step 4) holds.
- `BREAKS (REGRESSION: ...)`: a cause with no open issue, such as a timeout that closes the connection again. Exit 1.
- `UNEXPECTED`: the rule breaks with no known cause, or holds while a cause is present. Exit 1.

Read every counterexample, and every passing run you want to show someone, with the pstack `/statechart` skill. Give it `model/CoachConnection.tla`, the config `model/CoachConnection.cfg` and the view `model/statechart-view.ts`, or `model/RideRetirement.tla`, `model/RideRetirement.cfg` and `model/ride-retirement-view.ts`. It tells each break as numbered steps in the athlete's words. CoachConnection has millions of states, so its chart shows the bug paths only.

### A real bug or a modeling error?

- First, replay the path against the code, one step per action, as a test or a live run. Each fix pull request adds its replay as a regression test (for 411: `apps/desktop/tests/e2e/ride-analysis-cancel.spec.ts`, which now holds Activity review's ride-detail and original-file reads). The audit's first failing replays are on the operator's local branch `test/state-bug-repros`, which is not on GitHub.
- If the replay does not fail, assume the model is wrong until you show otherwise. Look for an action that is one step in the model but several awaits in the code, or the reverse.
- `TLC did not finish cleanly` means the model itself is broken, usually an `UNCHANGED` list that names a variable the action also sets. Fix the model.
- Never weaken a rule or a witness to make the check pass.

## When you change covered code on purpose

1. Run the check before your change. Note the result.
2. Make the change. Run the check again. It will say STALE for the functions you touched.
3. If your change flips one of the facts, `facts.ts` must read the new value from the code. The patterns for facts that are not fixed yet name what each fix was expected to add: `onConnectionOpen` in the sync coordinator (413), `signInRetry.observe(` in main's `reapplyCredential` (410), `"skipped-no-credential"` in the coordinator (410), `abortActiveWindow` in `store-runtime.ts` (412), `quietRun = { status: "interrupted" }` and `begin(true, quietRun.status === "interrupted")` in the coordinator (426). If your code uses other names, change the pattern in the same pull request.
4. If the model's steps no longer match the code, change the action in the model (`model/CoachConnection.tla` or `model/RideRetirement.tla`) and its comment. Keep one model step per indivisible step in the code.
5. Set the constants in the model's `.cfg` to the values the check printed.
6. Commit the code. Re-read each STALE function against its action. Only when the model describes the code, run `node .agents/skills/verify-intervals-sync-model/scripts/check.ts --confirm`. It refuses while covered files have uncommitted changes or any problem remains. It records the fingerprints and the sync commit (the `main` commit when the covered files match it, else your head). Put that commit on the "Sync commit" line above and commit both.
7. When a fix closes a finding, its rule turns to `holds` because its cause now reads false from the code, and step 2 of the run checks it.

The Training page is gone. The ride analysis anchors now point at Activity review: `AnalysisPassesSignal` reads the `ride-plan-detail` call in `apps/desktop-renderer/src/activity-review/wiring.ts`, `AnalysisTimesOut` reads `"plan.calendar": 30_000` in `packages/coach-client/src/call-timeouts.ts`, and the covered blocks are `startActivityReview` (`wiring.ts`) and `createRideDetailController` (`ride-detail-controller.ts`). Its reads pass no abort signal, so the flag reads false.

## Coverage

Each model action and the code it describes. `references/coverage.json` fingerprints these functions.

| Model action | Code |
|---|---|
| `LatchTo` | `packages/coach-client/src/client.ts` `latchTerminal`, `call` (`onAbort`), `onSocketClose`; `apps/desktop-renderer/src/coach-client.ts` `onTerminal` |
| `AnalysisTimesOut` | `client.ts` the call's timer and `timeOut`; `call-timeouts.ts` `"plan.calendar": 30_000` |
| `CoachAnswersStaleAnalysis` | `client.ts` `handleTerminal` (an unknown id latches a protocol fault); `activity-review/wiring.ts` `startActivityReview` and `activity-review/ride-detail-controller.ts` `createRideDetailController` (drops a stale read by generation) |
| `ProviderReconnects` | `coach-client.ts` `createDesktopCoachClientProvider`; `apps/desktop-renderer/src/intervals-sign-in-health.ts` `follow` and `refresh` |
| `AthletePressesSync`, `WindowSettlesRejectedSync`, `WindowRereadsSyncState`, `WindowPublishesSyncResult`, `Shown` | `apps/desktop-renderer/src/training-sync.ts` `createTrainingSyncCoordinator` (`quietRun`, `publish`, `interrupted`, `reask`); `training-context/manual-sync.ts` `toManualSyncViewState` |
| `AthleteConfirmsFtp` | `apps/desktop-renderer/src/activity-review/wiring.ts` `written`; `boot.ts` `refreshQuietly` |
| `WindowStartsRefresh`, `TrainingRefreshLands` | `apps/desktop-renderer/src/boot.ts` `refreshTrainingContext`; `training-context/controller.ts` `fetchState` |
| `AthleteOpensAnalysis`, `AthleteChangesRide`, `CoachAnswersAnalysis` | `apps/desktop-renderer/src/activity-review/wiring.ts` `startActivityReview`; `apps/desktop-renderer/src/activity-review/ride-detail-controller.ts` `createRideDetailController` |
| `ChatDetectsProtocolFault` | `apps/desktop-renderer/src/chat/controller.ts` both `failProtocol`s |
| `LaneGrants`, `CoachDeadlinePasses` | `packages/coach/src/store-runtime.ts` `admit`, `enter`, `leave`, `runWindowAfter`, `runOutsideWindow` |
| `SchedulerStartsWindow` | `store-runtime.ts` `runScheduledWindow` |
| `CoachFinishesWindow` | `packages/coach/src/operations.ts` `sync`; `daemon/rpc-server.ts` `case "sync"` (no detach signal, so the coach keeps syncing after the window goes away) |
| `CoachAppliesClear`, `CoachDeadlinePasses`, `MainClientTimesOut` | `operations.ts` `configureRuntime` and `RUNTIME_CONFIGURATION_DEADLINE_MS` (30 s less 5 s); `call-timeouts.ts` `configureRuntime: 30_000` |
| `ReplyRuns` (in `CoachAppliesClear`, `ApplyStoredSignIn`) | `packages/coach/src/runtime-bundle.ts` `replace` (`busy-replying`); `composition.ts` `changesNothing ? "wait" : "refuse"` |
| `ApplyStoredSignIn`, `RetryFires` | `apps/desktop/src/main/credential-runtime.ts` `reapplyStoredCredential`; `index.ts` `reapplyCredential`; `intervals-sign-in-retry.ts` `observe`; `packages/coach/src/composition.ts` `assertIntervalsOwner` call |
| `LaunchReappliesSignIn` | `apps/desktop/src/main/index.ts` `await vault.reapplyConfigured()`; `credential-vault.ts` `reapplyConfigured` (`replay` of every stored slot) |
| `AthleteRetriesSavedKeys` | `credential-vault.ts` `retryFailed` (`replay` of the failed slots) |
| `AthleteDisconnects`, `MainFinishesDisconnect` | `credential-runtime.ts` `clearCredential` (a refusal throws `CredentialRuntimeRefusal`); `credential-vault.ts` `deleteCredential` (`if (shouldClearRuntime)`, refused `runtime-unavailable` on `busy-replying`) |

RideRetirement:

| Model action | Code |
|---|---|
| `SyncFetches` | `packages/sync-intervals-icu/src/reference-capture-source.ts` `activity_inventory: inventoryActivityWindow(` (one GET of the window's activities); `activity-inventory.ts` `inventoryActivityWindow` (complete only when the answer is an array and every row has an id) |
| `SyncImports` | `packages/coach/src/capture.ts` `await node.importBatchWithReport(` (the listed rides), then the store transaction (settings, wellness, streams); `packages/kernel-node/src/ingest/import-files.ts` `importWith` (an import that carries a retired id takes the full rebuild); `packages/kernel/src/ingest/settled-import.ts` `importArtifactsSettlingRides`; `upstream-retirement.ts` `answeredExternalIds`, `planRetirement` and `writeRetirementInTransaction` (the import's rebuild deletes the retirement of every id it answers for) |
| `SyncReconciles` | `capture.ts` `if (batch.activity_inventory.complete)` (the last store step); `packages/coach/src/confirmed-window.ts` `reconcileConfirmedWindow` (list the missing rides, ask about the checked ones, import the rides intervals.icu answers with, then reconcile with the ids it answered not found for; a throw is caught, logged and retires nothing), `activityChecks` and `MAX_ACTIVITY_CHECKS` (at most 8 rides a sync, starting at a ride picked from a hash of the sync's time: checked and deferred), `landPresentRides`; `packages/sync-intervals-icu/src/activity-presence.ts` `confirmActivities`, `check`, `isActivityNotFound`, `land` (one GET per ride; only 404 JSON `Activity <id> not found` for the same id is deleted; asking skips a ride after other failures and stops after a rate limit, a request error or the budget, and keeps the analytics curves' 4 requests free); `ingest/dedup-rekey.ts` `missingFromUpstreamList`; `packages/kernel/src/ingest/upstream-retirement.ts` `missingFromList` (stored rides dated in the window that the list left out), `planRetirement` (retires only the missing ids in the deleted set it is given), `writeRetirementInTransaction`; `ingest/dedup-rekey.ts` `runGlobalReplan`; `packages/coach/src/store-runtime.ts` `logUpstreamWindow` (a failed reconcile, deferred checks, unclear answers and rides that did not land are logged, with counts and reasons only) |
| `CaptureFails` | `capture.ts` the persistence `try` (`ReferenceCaptureRunError("persistence")`) |
| `AuditLists` | `packages/coach/src/backfill.ts` `runActivityAuditPages`, run only by the CLI's backfill audit (`backfill-command.ts`), never by the app's sync; its import goes through `importWith` like `SyncImports` |
| `StoreRebuilds` | `dedup-rekey.ts` `runGlobalReplan` (skips retired records and FIT files whose every id is retired); `import-files.ts` `bringsRetiredFile` (a file with a retired file's bytes takes the full rebuild) |
| `Settled` (in every action that changes what is shown) | `upstream-retirement.ts` `readSessionCandidates`, `settleRideStateInTransaction`, `rideTarget`, `moveRows`, `parkRide`, `readParkedReviews`, `landingParkedReviews`, `holdsRideState`, `RIDE_REVIEW_TABLES`, `RIDE_READ_TABLES`: a ride that leaves has its file reads and plan match deleted and its verdict and note kept aside with its candidates; a ride whose key changes takes them along; a kept-aside note lands when one of its candidates shows again on a key no live ride keeps or claims, the latest kept-aside note first |

## Scope and bounds

Verified: every order of the actions above, with at most 2 Sync presses, 1 FTP confirm (a quiet sync), 1 ride analysis open, 1 chat reply, 2 connection drops (socket closes or chat protocol faults), 2 network changes, 1 scheduled window and 1 Disconnect. The launch starts online or offline. With every fix on, the model has about 16 million states.

Assumptions, each a claim about timing in the code:

- `latchTerminal` and everything it rejects is one step.
- The sync coordinator's catch runs on a microtask, so it settles before a new connection can open over IPC.
- A clear's apply, a cancel and a lane hand-over take milliseconds. Only a running sync window is long enough for the 25 s and 30 s deadlines to pass. A fix that cancels the sync for a clear must make that true.
- A re-apply of the stored sign-in waits for the window lane, so the model runs it only when the lane is free.
- A scheduled retry that fires while offline, or while a reply runs, reschedules itself. The model leaves that step out; the rule's second half fails if a fix gives up instead.
- The window's streaming chat reply stands in for the coach's running turns (`ReplyRuns`). A reply the window was cut off from ends on the coach soon after.

Left out:

- Main's own coach calls. Each opens its own connection (`credential-runtime.ts` `call`), so they cannot fail a window call.
- A coach restart. The app reloads the window when it starts a new coach; the restart path belongs to the onboarding work.
- A sync the coach turns away with -32005 before it starts, while it closes admission for an upgrade. Any other error before the start stays a protocol fault. The window does not refresh Training, since the coach ran nothing. An athlete's press ends on Try again. A refused re-ask stays interrupted, so the next connection asks again.
- The open Calendar, Activity review, or FTP-question refresh that `boot.ts` starts once the Training and Plan refresh lands (`refreshOpenCalendarPage`, `refreshOpenFtpQuestion`). The sync does not wait for it.
- Sync now pressed while a quiet sync runs. It joins that sync and shows its result (`request` clears `quietRun`); the model presses only when no sync runs.
- Coach replies outside the window (Telegram) also hold `runningTurns`; the window's reply covers the same refusals.
- Sign-in health, Setup and Settings rows, Plan and spend contents after a reconnect. The rule checks the sidebar and the training context.
- A rejected token (401 or 403), the backfill cursor (issue 414) and the plan calendar (issues 384 and 382).
- A scheduled window refreshes the coach's data without telling the window. The rule counts only windows the window asked for.
- Protocol faults on the sync call itself, which publish "Sync unavailable".
- The 24-hour sync call timeout, and `runWindow` joining a running window (the model queues it, which only adds orders).
- `getRuntimeConfig` waiting behind a queued clear (part of issue 412).
- A stored intervals.icu value that is a pasted API key. `replay` marks it retired and never applies it (PR 1386). The model's stored sign-in is a browser sign-in.

RideRetirement verifies every order of: the athlete deleting any ride on intervals.icu, uploading a deleted ride's file again (a new id, the same bytes), moving a ride to before the window or days passing so a ride ages out (1 of the two), writing a verdict or note, up to 3 syncs (each a fetch that is complete, a complete-looking list that leaves rides out, partial or failed; then the import and the store transaction; then the reconcile, which asks about at most `MaxChecks` = 1 of the rides the list left out (the code asks up to 8), with a store failure possible after the import), 1 history audit that lists every ride intervals.icu has, and 1 later rebuild. Each ride the reconcile asks about gets a not-found answer if intervals.icu no longer has it, or its answer if it does, and any subset of them gets no clear answer instead. Any subset of the rides it answers with may fail to land. intervals.icu answers not found for a ride it still has at most once (`MaxWrongAnswers`), so the rules about a wrongly hidden ride stay reachable. Three rides start synced: two in the window, one older. About 18.1 million states.

Assumptions:

- The window lane runs one sync at a time, and in a sync the bulk FIT backfill runs before the capture, so no other import lands between a capture's import and its reconcile.
- intervals.icu answers the window with one list; there is no paging and no limit (`rangeUrl` sends only `oldest` and `newest`). A non-200 or oversize answer throws, so the capture persists nothing.
- The reconcile and its rebuild are one store transaction, and so are an import and its settle (`finalizeBatchInTransaction`).
- intervals.icu answers 404 with `Activity <id> not found` only for an activity it does not have for this key. A live check on a test athlete saw exactly that for a just-deleted activity, with or without `?intervals=true`, and for an id that never existed. The model allows one wrong not-found answer for a ride it still has, as an intervals.icu fault, and `RideOnIntervalsIsNeverRetired` names that one exception.
- The reconcile's questions to intervals.icu are one step. An athlete action during them is ordered before or after the step, which gives the same answers.
- The capture's reconcile is its last store step. The sidecar files and the capture manifest are written after it, and a failure there leaves the reconcile in place: it was made from a complete list, and everything that list carried is stored.
- A reconcile that throws (`reconcileConfirmedWindow` catches it and returns `failed`) needs no action of its own. Its transaction rolls back, so it retires nothing, which is the same state as a `SyncReconciles` with every checked ride in `errs`; rides it already landed are the `landed` subset. The sync and its sidecars go on.
- `MaxChecks` is 1 because the model has two rides in the window, so a cap of 1 is the smallest that leaves one ride for a later sync. The code's cap is 8; `CapsChecks` reads that it is a positive whole number and that only the capped list is asked about.

Left out:

- A 404 for an activity this key cannot see, such as another athlete's. It would read as deleted: the ride would leave and its verdict and note would be kept aside. The sync asks only about ids the store got from intervals.icu with this athlete's key.
- A ride intervals.icu answers with that cannot be stored (a Strava stub, a hidden activity, or a row the landing rejects). It stays on its old date, and every sync asks about it again. The model covers it as a ride that did not land.
- Which rides get no clear answer, and which rides a sync asks about. Asking skips a ride after most failures and stops after a rate limit, a request error or the request budget; the model lets any subset of the checked rides go unanswered, and lets any `MaxChecks` of the missing rides be the checked ones.
- A deleted ride's file uploaded again reaches the app only as the new id's record: the bulk FIT backfill's cursor moves forward by date, so it never downloads the upload's file. The store joins the upload to the deleted ride, and moves the verdict and note to it, only when the upload is imported while the deleted ride is still in view: in the same sync as the delete, or any sync before the one that retires it. An upload that arrives after a sync retired the deleted ride, or while a sync runs after its list was fetched, shows without them; they stay kept aside. `ReuploadKeepsReview` covers only an upload made between syncs before the retirement, with no list since that left rides out.
- `DeletedRideLeavesAfterFullSync` holds once a complete list was fetched and intervals.icu answered not found for the deleted ride. A ride whose answer was unclear, or that the sync did not ask about, stays in the app until a sync gets a clear answer for it (`RetiredOnlyOnNotFound`). Deleting every ride in the window, or most of it, leaves over one or more syncs, at most 8 rides a sync.
- Which kept-aside note lands when several want one key. The model has rides, not keys, so it cannot say that a kept-aside note never hides the note on a ride intervals.icu still lists. `landingParkedReviews` lands a kept-aside note only on a key no live ride keeps or claims, and the latest one first; kernel-node `upstream-retirement.test.ts` covers it.
- Rides dated before the window that the athlete deletes. They stay, by design (see D10 above).
- A FIT file the athlete imported by hand with the same bytes as a retired ride's intervals.icu file. The store keeps one copy of the bytes and records no local provenance, so the file is the deleted ride: it is hidden with the ride, and an import of those bytes takes the full rebuild so it never shows in between. It is not an answer from intervals.icu, so it never restores the ride.
- Session keys. The model's ride is the athlete's ride; `Group` stands for the store keying a deleted ride and its re-upload to one session. In the code a ride that leaves or whose key changes is followed by its candidate ids: its verdict and note move with it to its new key, are kept aside while none of its candidates shows, and land when one shows again on a key no other ride keeps or claims. A note never lands on a key another ride keeps.
- The data export. It carries kept-aside verdicts and notes (`parked_ride_review`) as authored rows; it does not carry retirements.
