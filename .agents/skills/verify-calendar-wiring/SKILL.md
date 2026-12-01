---
name: verify-calendar-wiring
description: Model-check the desktop renderer controller and store wiring for Calendar sheets, Activity review FTP panel and ride-detail lap polling, and Plan creation's FTP refresh across async syncs with TLC TLA+. Use before and after any change to apps/desktop-renderer/src/calendar/wiring.ts, apps/desktop-renderer/src/calendar/workout-opener.ts, apps/desktop-renderer/src/activity-review/wiring.ts, apps/desktop-renderer/src/activity-review/controller.ts open/load (a Calendar ride opening Activity review), apps/desktop-renderer/src/activity-review/ftp-controller.ts, apps/desktop-renderer/src/activity-review/ride-detail-controller.ts, apps/desktop-renderer/src/page-wiring.ts, boot.ts refreshTrainingContext, or chat/controller.ts plan creation edit/refresh wiring.
---

# Verify Calendar, Activity review, and Plan creation renderer wiring

The backend state machines behind Calendar and Activity review live in `verify-calendar-machines`. This skill verifies the renderer controller and store wiring that sits above them: how async syncs, FTP reloads, lap-read polling, file-landing callbacks, and open Calendar sheets interleave across `await` boundaries and microtasks.

Sync commit: `0fb0353f6`. Every model action, code fact, and function fingerprint in `references/coverage.json` was last confirmed at that commit.

## When to run it

Run the check before and after changing any file in the coverage table below. If covered functions changed since the sync commit without re-confirmation, the script exits `3` (`STALE`) and lists every changed anchor.

To check git history for covered files since the sync commit:

```bash
git log --oneline 0fb0353f6..HEAD -- apps/desktop-renderer/src/page-wiring.ts apps/desktop-renderer/src/boot.ts apps/desktop-renderer/src/chat/controller.ts apps/desktop-renderer/src/activity-review/controller.ts apps/desktop-renderer/src/activity-review/ftp-controller.ts apps/desktop-renderer/src/activity-review/ride-detail-controller.ts apps/desktop-renderer/src/activity-review/wiring.ts apps/desktop-renderer/src/calendar/wiring.ts apps/desktop-renderer/src/calendar/workout-opener.ts
```

## Run

From the repository root:

```bash
node .agents/skills/verify-calendar-wiring/scripts/check.ts
```

Options:

- `--model <name>` runs one model (`plan-ftp`, `ftp-panel`, `ride-detail`, or `calendar-sheets`).
- `--trace <Rule>` runs one rule and prints every variable that changed on each step.
- `--confirm` records refreshed fingerprints and the sync commit in `references/coverage.json` after you verify the models still match committed code.

Requirements:

- Node 24+ and Java 11+. The script locates Java via `JAVA`, `JAVA_HOME`, `java` on `PATH`, or mise-installed JDKs.
- TLC 1.7.4 (`tla2tools-1.7.4.jar`), cached and SHA-256-verified in `~/.cache/enduragent-verify/` (override with `TLA2TOOLS`). First run downloads it automatically if missing.

What one run checks:

1. Extracts 22 boolean code facts from live TypeScript code via `scripts/facts.ts` (ignoring comments) and checks each committed `.cfg` matches them.
2. Runs TLC on `TypeOK` and every rule whose code facts say it holds.
3. Runs TLC on every rule with an active finding or regression and prints its shortest counterexample.
4. Runs TLC on the fixed variant for every open finding (confirming the root-cause fix makes the rule hold across all interleavings).
5. Runs every rule's reachability witness (must fail, proving no rule passes vacuously) and every rule's broken-flag mutants (must fail, proving each rule catches regressions).
6. Compares every covered function's normalized source fingerprint against `references/coverage.json`.

Exit codes: `0` when models, code facts, findings, witnesses, broken variants, and fingerprints agree; `1` on a regression, unexpected hold/break, cfg drift, or model error; `2` when Java or TLC is unavailable; `3` when covered code changed since the sync commit.

## The four models and their rules

Never weaken an invariant to make a run pass. Findings in current code stay reported as findings until the product code is fixed.

### 1. Plan creation FTP refresh (`model/plan-ftp/PlanFtpWiring.tla`)

| Rule                              | Plain promise                                                                                                    | Harm when broken                                                                                                                                        | Status at `0fb0353f6`   |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `OpenFtpQuestionFreshAfterSync`   | When the FTP question is the active open question and no reload is in flight, it shows the latest synced FTP.    | After a sync brings a new FTP from intervals.icu, the open FTP question stays on stale FTP options.                                                     | Holds                   |
| `NoSpuriousRefreshWithoutPlan`    | A sync while no Plan creation is active never calls `refreshPlanCreation()`.                                     | Every background sync sends unnecessary `listPlanningRequests` RPCs even with no active Plan creation.                                                  | Holds                   |
| `EditedFtpQuestionFreshAfterSync` | When the athlete reopens or edits an already-answered FTP question after a sync, it shows the latest synced FTP. | Answering FTP, syncing a new FTP, and clicking Edit on FTP (or syncing while editing) renders stale pre-sync FTP options (known `5b` edit-answers bug). | **BREAKS (Finding F1)** |

### 2. Activity review FTP panel (`model/ftp-panel/FtpPanelWiring.tla`)

| Rule                            | Plain promise                                                                                                                                 | Harm when broken                                                                                                                                                                                 | Status at `0fb0353f6`         |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| `SingleAnswerAndLockedClose`    | At most one FTP answer RPC runs at a time, only with a visible proposal, and `close()` cannot dismiss the sheet mid-answer.                   | Double-submitting or closing mid-write could send conflicting FTP writes to intervals.icu or drop write confirmation feedback.                                                                   | Holds                         |
| `NoStaleFtpOnOpen`              | Opening the FTP sheet or returning to Activity review never renders stale cached FTP/proposal data before the fresh read lands.               | Opening the FTP sheet flashes the previous FTP proposal reason for 1+ frames until `load()` resolves, and leaving Activity review without closing keeps the sheet flashing stale data on return. | **BREAKS (Findings F2, F2b)** |
| `AnswerNeverOverwrittenByLoad`  | An overlapping `ftp.load()` never overwrites the panel mid-answer or reverts it to pre-answer FTP data after `answer()` resolves.             | A lap read, file landing, ride decision, or sync calling `ftp.load()` during Confirm hijacks `generation` and can overwrite the newly written FTP and cleared proposal back to the old FTP.      | **BREAKS (Finding F3)**       |
| `WrittenNoticeMatchesLatestFtp` | The `"written"` notice always matches the FTP version actually written, and never suppresses `refreshRides()` on a later external FTP change. | Leaving the FTP sheet open after Confirm and later loading a new external FTP shows `"FTP set to <new watts>"` and skips `refreshRides()`.                                                       | **BREAKS (Findings F4, F3)**  |

### 3. Activity review ride detail, lap polling & opening a ride from Calendar (`model/ride-detail/RideDetailWiring.tla`)

| Rule                                  | Plain promise                                                                                                                                           | Harm when broken                                                                                                                                                                                    | Status at `0fb0353f6`   |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `DetailMatchesShownRide`              | Displayed ride detail and any armed poll timer always match the currently shown ride, and clear when hidden or disposed.                                | Switching rides quickly or closing Activity review shows the wrong ride's planned-vs-done steps or leaks background polls.                                                                          | Holds                   |
| `LapPollingBoundedAndIdleWhenSettled` | At most one 1.5 s lap-poll timer is armed, only while reading, and consecutive failures stop polling at `LAP_READ_FAILED_POLLS`.                        | Overlapping refreshes leak duplicate timers or coach errors spin forever on "Reading laps...".                                                                                                      | Holds                   |
| `LapsLandedNotifiesOncePerRide`       | `lapsLanded` calls `review.refresh()` and `ftp.load()` only when the same ride transitions from reading to settled/failed, never on intermediate polls. | Every 1.5 s poll would hammer verdict and FTP RPCs, or switching rides would trigger reloads for the wrong ride.                                                                                    | Holds                   |
| `DetailCatchesUpAfterFileOrSync`      | Once a ride's file lands or a sync completes and reads settle, a ready ride detail never remains stuck on stale pre-file/pre-sync data.                 | When `check-file` lands a ride file or a sync finishes while initial `detail.show()` is still `"loading"`, `detail.refresh()` returns early and strands planned-vs-done on pre-file/pre-sync state. | **BREAKS (Finding F5)** |
| `CalendarRideOpensOnlyThatRide`       | Opening a ride from the Calendar shows, and so reads, only that ride in Activity review, until the athlete picks another ride or leaves.                | Clicking a Calendar ride lands on, or passes through, another ride (the newest, or the one picked last visit): its detail read starts and its first coach's verdict can be written.                 | Holds                   |

### 4. Calendar sheets, workout opener & navigation (`model/calendar-sheets/CalendarSheetsWiring.tla`)

| Rule                                  | Plain promise                                                                                                                                                | Harm when broken                                                                                                                                                                         | Status at `0fb0353f6`   |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `InFlightMutationProtectedByClearFor` | `openThisWeek`, `openDetails`, `openWorkout`, and `replace()` never close an in-flight Change (`working`), Move (`moving`), or End Plan (`ending`) mutation. | Opening Calendar or Replace mid-mutation hides the busy sheet and drops its confirmation/error feedback.                                                                                 | Holds                   |
| `WorkoutNoteFollowsWorkoutSheet`      | The workout note controller's open sheet always matches the open workout card sheet.                                                                         | Closing or switching workout sheets would fail to flush typed notes or attach the wrong workout's draft.                                                                                 | Holds                   |
| `AutoOpenCalendarOnlyInChat`          | Plan activation only auto-navigates to Calendar if the athlete is still on Chat when the microtask runs.                                                     | Switching to Activity review or Settings right as Plan activation settles gets yanked unexpectedly to Calendar.                                                                          | Holds                   |
| `AtMostOneCalendarSheetOpen`          | At most one of Workout, Plan details, Changed in intervals.icu, or Move sheets is open in the store at once.                                                 | Opening Plan details, Change, Move, or another workout while `openWorkout`'s read is in flight lets `opener.observe` open a second sheet on top of it (even over an in-flight mutation). | **BREAKS (Finding F6)** |
| `OpenerCancelledWhenNavigatingAway`   | A pending `openWorkout` request never hijacks navigation after the athlete leaves Calendar or explicitly pages weeks.                                        | Leaving Calendar or clicking Previous/Next week while `openWorkout`'s read is in flight still jumps back to the workout's week and opens its sheet when the read lands.                  | **BREAKS (Finding F7)** |

## Open findings at `0fb0353f6`

Every finding below is a real counterexample (first found on `origin/main` at `96031cc80`, still open at `0fb0353f6`), verified by TLC:

- **F1 (`EditedFtpQuestionFreshAfterSync`)**: `StartPlanCreationAtFtp` -> `AnswerFtpQuestion` -> `SyncUpdatesFtp` (`page-wiring.ts:22` sees `openQuestion.kind !== "ftp-question"` and skips `refreshPlanCreation()`) -> `PressEditFtp` (`chat/controller.ts:2390` reopens cached `answeredSummaries` without reloading) -> editor displays stale pre-sync FTP. (Also breaks when `SyncUpdatesFtp` arrives while already editing FTP.)
- **F2 / F2b (`NoStaleFtpOnOpen`)**: `EnterActivityReview` -> `CoachFtpChangesExternally` (`v2`) -> `LoadResolvesOk` (caches stale `v1`) -> `OpenFtpSheet` (`ftp-controller.ts:72` synchronously publishes cached `ready` `v1` before `void load()` finishes). Separately (F2b), leaving Activity review (`activity-review/wiring.ts:169`) never calls `ftp.close()`, so re-entering Activity review renders the open sheet with stale `v1` (and even if leave calls `ftp.close()`, an answer that was busy on leave and settles off-page still needs `ftp.close()` or a loading transition on re-entry).
- **F3 (`AnswerNeverOverwrittenByLoad`)**: `EnterActivityReview` -> `LoadResolvesOk` -> `OpenFtpSheet` -> `LoadResolvesOk` -> `StartFtpAnswer` (`busy = true`, `generation = 3`) -> `BackgroundTriggerFtpLoad` (`ftp-controller.ts:49` runs while `busy !== null`, bumps `generation = 4`, snapshots pre-write `v1`) -> `AnswerResolvesWritten` (writes `v2`, sets `notice = "written"`, does not bump `generation`) -> `LoadResolvesOk` (`mine = 4 === generation`, overwrites `panel` back to stale `v1` under `notice = "written"`).
- **F4 (`WrittenNoticeMatchesLatestFtp`)**: After `AnswerResolvesWritten` (`writtenVer = 2`, `notice = "written"`), sheet stays open -> `CoachFtpChangesExternally` (`v3`) -> `BackgroundTriggerFtpLoad` -> `LoadResolvesOk` (`ftp-controller.ts:65` spreads `...state` without clearing `notice`, displaying `"FTP set to v3"` and causing `activity-review/wiring.ts:118` `next.notice !== "written"` to suppress `refreshRides()`).
- **F5 (`DetailCatchesUpAfterFileOrSync`)**: `ShowRide("r1")` (coach at `"pre-file"`, `detail` enters `"loading"` with read in flight) -> `FileOrSyncLands("r1")` (coach moves to `"settled"` and calls `detail.refresh()`, which returns early at `ride-detail-controller.ts:135` because `state.kind === "loading"`) -> `ReadResolvesOk` (delivers stale `"pre-file"` and stops with no follow-up read).
- **F6 (`AtMostOneCalendarSheetOpen`)**: Calendar loads to `ready` -> `OpenWorkoutFromNav("wA", "w1")` (arms `opener` with `show: "sheet"`, starts refresh) -> `ClickOpenDetails` (`detailsSheet = "open"`, does not cancel `opener`) -> `CalendarReadResolves` (`opener.observe` opens `workoutSheet = "wA"` while `detailsSheet = "open"` -> two sheets mounted simultaneously in `CalendarView.tsx`).
- **F7 (`OpenerCancelledWhenNavigatingAway`)**: `OpenWorkoutFromNav("wA", "w1")` (arms `opener`, starts read) -> `SwitchView("chat")` (leaving Calendar does not cancel `opener`) -> `CalendarReadResolves` (`opener.observe` opens `workoutSheet = "wA"` off-page; or after `ClickPageWeek("w2")`, `opener.observe` overrides the athlete's week navigation).

## Read a result with `/statechart`

Read every counterexample — and any passing flow diagram you want to inspect or share — with the pstack `/statechart` skill. Pass the model's `.tla`, `.cfg`, and `view.ts`:

- `model/plan-ftp/PlanFtpWiring.tla`, `model/plan-ftp/PlanFtpWiring.cfg`, `model/plan-ftp/view.ts`
- `model/ftp-panel/FtpPanelWiring.tla`, `model/ftp-panel/FtpPanelWiring.cfg`, `model/ftp-panel/view.ts`
- `model/ride-detail/RideDetailWiring.tla`, `model/ride-detail/RideDetailWiring.cfg`, `model/ride-detail/view.ts`
- `model/calendar-sheets/CalendarSheetsWiring.tla`, `model/calendar-sheets/CalendarSheetsWiring.cfg`, `model/calendar-sheets/view.ts`

### Telling a real bug from a modeling error

1. Replay TLC's printed step list 1-to-1 against the real renderer controllers in a Vitest test (each TLA+ step maps to one synchronous JS turn or one promise settlement). If the test reproduces the violation, it is a real product bug.
2. If the replay cannot fail because of a real guard the model omitted, tighten the TLA+ action guard to match the code — never weaken an invariant or witness.
3. If `check.ts` reports a TLC execution error (e.g. `UNCHANGED` warning or syntax error), fix the `.tla` spec.

## Updating the verification after an intended code change

1. Run `node .agents/skills/verify-calendar-wiring/scripts/check.ts` before editing to see the current baseline.
2. Edit product code and run `check.ts` again. Touched functions appear under `STALE`; if you fixed one of Findings F1-F7, its fact in `scripts/facts.ts` flips and its rule moves from `BREAKS (finding ...)` to `holds`.
3. If a fix uses a different code structure than `scripts/facts.ts` matches, update the fact extractor in `scripts/facts.ts` (reading live code only, never comments) and keep the model's `.cfg` constants synced with the printed code facts.
4. If the control flow changed, update the corresponding `.tla` action so every synchronous JS turn between `await`s remains one atomic TLA+ step.
5. Commit the covered product code first. Only after confirming every changed function matches its TLA+ model, run `node .agents/skills/verify-calendar-wiring/scripts/check.ts --confirm`, update the sync commit at the top of this file, and commit the updated skill files.
6. If covered code drifted across commits that did not recheck this skill, use `/maintain-formal-verification-skill` to bring the models, facts, and fingerprints back in line.

## Coverage record

Every model action and its fingerprinted source anchor in `references/coverage.json`:

| Model             | Model actions                                                                                                                                                                                                                                                                            | Covered code                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plan-ftp`        | `SyncUpdatesFtp`, `RefreshLoadResolves`, `PressEditFtp`, `CancelEditFtp`                                                                                                                                                                                                                 | `apps/desktop-renderer/src/page-wiring.ts` (`refreshOpenFtpQuestion`, `refreshOpenCalendarPage`); `apps/desktop-renderer/src/boot.ts` (`refreshTrainingContext`); `apps/desktop-renderer/src/chat/controller.ts` (`refreshPlanCreation`, `editPlanCreation`, `cancelPlanCreationEdit`)                                                                                                                                       |
| `ftp-panel`       | `EnterActivityReview`, `LeaveActivityReview`, `OpenFtpSheet`, `CloseFtpSheet`, `BackgroundTriggerFtpLoad`, `LoadResolvesOk`, `LoadResolvesFailed`, `StartFtpAnswer`, `AnswerResolvesWritten`, `AnswerResolvesFailed`                                                                     | `apps/desktop-renderer/src/activity-review/ftp-controller.ts` (`load`, `open`, `close`, `answer`); `apps/desktop-renderer/src/activity-review/wiring.ts` (`createFtpController`, `store.subscribe`)                                                                                                                                                                                                                          |
| `ride-detail`     | `ShowRide`, `HideView`, `OpenRideFromCalendar`, `RidesReadLands`, `FileOrSyncLands`, `RefreshWhileReading`, `PollTimerFires`, `ReadResolvesOk`, `ReadResolvesFail`, `DisposeController`                                                                                                  | `apps/desktop-renderer/src/activity-review/ride-detail-controller.ts` (`read`, `again`, `show`, `refresh`, `dispose`); `apps/desktop-renderer/src/activity-review/wiring.ts` (`createRideDetailController`, `createRideReviewController`, `openRide`, `store.subscribe`); `apps/desktop-renderer/src/activity-review/controller.ts` (`open`, `load`); `apps/desktop-renderer/src/page-wiring.ts` (`refreshOpenCalendarPage`) |
| `calendar-sheets` | `SwitchView`, `ActivatePlanInChat`, `RunActivateMicrotask`, `OpenThisWeek`, `OpenDetailsFromNav`, `OpenWorkoutFromNav`, `CalendarReadResolves`, `ClickPageWeek`, `ClickOpenDetails`, `ClickOpenWorkout`, `CloseWorkoutSheet`, `PressReplacePlan`, `OpenChangeWorking`, `OpenMoveWorking` | `apps/desktop-renderer/src/calendar/wiring.ts` (`clearFor`, `replace`, `createWorkoutOpener`, `bindCalendarWorkoutActions`, `bindCalendarDetailsActions`, `bindCalendarChangeActions`, `bindCalendarMoveActions`, `bindCalendarActions`, `store.subscribe`); `apps/desktop-renderer/src/calendar/workout-opener.ts` (`createWorkoutOpener`)                                                                                  |

## Bounds, assumptions, and exclusions

Bounds checked by `scripts/check.ts` (full run finishes in ~30 s):

- `plan-ftp`: 1 sync transition (`coachFtp \in {1, 2}`), 1 active Plan creation flow reaching FTP and Edit answers (13 distinct states).
- `ftp-panel`: `MaxGen = 4`, `MaxVer = 3`, 1 open/close/answer/load surface with external FTP/proposal changes and background `ftp.load()` triggers (3,719 distinct states on current code; 2,310 fixed).
- `ride-detail`: 2 rides (`r1`, `r2`, where `r2` is the newest and may be missing from the cached rides read), `MaxGen = 4`, `MaxFailedPolls = 2` (models `LAP_READ_FAILED_POLLS = 20` at bound 2), one pending `controller.open()` rides read at a time (a newer open supersedes it, as `generation` does), and an opening from the Calendar needing at most two `detail.show()` calls (52,313 distinct states on current code; 45,082 fixed).
- `calendar-sheets`: 2 workouts (`wA`, `wB`), 2 weeks (`w1`, `w2`), 4 sheet layers (`workout`, `details`, `change`, `move`), and 1 pending `opensCalendarAfterActivate` microtask (14,980 distinct states on current code; 2,492 fixed).

Assumptions:

- Each TLA+ action corresponds to one synchronous JS turn between `await`s, a single timer callback, or a single microtask.
- Backend RPC semantics (`plan.calendar`, `listPlanningRequests`) are abstracted to snapshot reads and version updates; backend state machines are verified separately by `verify-calendar-machines` and `verify-intervals-sync-model`.

Not covered by these models:

- Backend intervals.icu mirror, week delivery, FTP proposal rules, and coach text state machines (covered by `verify-calendar-machines`).
- Shared coach WebSocket connection lifecycle, quiet sync retries, and credential Disconnect (covered by `verify-intervals-sync-model`).
- Wall-clock durations (`POLL_MS = 1_500`, `WAITING_READ_MS = 60_000`, `WORKOUT_NOTE_SAVE_DELAY_MS = 1_000`, `SENDING_POLL_MS = 1_500`).
- Approve sheet polling (`approve-controller.ts`), cleanup banner polling (`cleanup-controller.ts`), calendar settings toggles (`settings-controller.ts`), and DOM focus management.
- A failed rides read after opening a ride from the Calendar, and a ride picked in the Activities list while that read is in flight (the landing read selects the Calendar ride again, as a plain open selects the newest ride).
- Which Calendar ride tiles open Activity review: the 120-day window gate in `CalendarGrid.tsx` is a render rule, proved by `calendar-surface.test.tsx`.
