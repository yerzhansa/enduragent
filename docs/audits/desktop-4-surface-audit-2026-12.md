# Desktop 4-surface audit, December 2026

An evidence-backed bug and UX audit of the four core Desktop surfaces: Chat, Plan Creation, Calendar and Activity review. Every finding is sorted into one of four buckets, so the team can see what is broken today and what the planned Single-Chat and 30-second Plan Creation redesigns delete on their own.

## How this audit was done

- **Code base:** `origin/main` at `72b421a26` (Version Packages, [PR #1387](https://github.com/yerzhansa/enduragent/pull/1387)). Since then only [PR #1401](https://github.com/yerzhansa/enduragent/pull/1401) has landed, and it changes agent skill files, not product code.
- **App:** the real Desktop app, launched hidden (`ENDURAGENT_ACCEPTANCE_HIDDEN=1`) through the Playwright end-to-end harness. The harness fakes the coach backend (`PlanCreationBackend`) and intervals.icu (`createMemoryPlanCalendar`).
- **Data:** synthetic only. Every date is in 1998, and no real athlete data was used. No live intervals.icu key was used.
- **States captured:**
  - empty app;
  - active Plan (week 2 of 4, with done, done differently, missed, extra and "Is this it?" rides);
  - workout change preview;
  - race week;
  - ride review;
  - sync failed;
  - the Plan Creation intake;
  - a held change check.
- **Widths and themes:** 1180 × 820 (the default window), 760 (the minimum width), and a sweep of 780 to 1100 px for layout. Key states were captured in light and dark mode.
- **Probes:** each screenshot came with a DOM probe that listed controls past the window edge, clipped or overflowing text, and busy or disabled controls.
- **Screenshot names:** each finding cites screenshots by file name: `<state>--<width>-<theme>.png`. The cited light-mode screenshots are embedded under [Screenshots](#screenshots) at the end.
- **Existing specs also run:**
  - `race-page.spec.ts`: 6 passed.
  - `activity-review-planned-done-layout.spec.ts`: 10 passed.
  - `page-header-narrow.spec.ts`: passed.
- **What this audit did not change:** no product code, CSS or i18n file. The capture specs were throwaway and are not part of this change.

### Kill zones used for sorting

ADR-0093 and ADR-0094 are not in `docs/adr` yet; the latest there is ADR-0092. The two zones below follow the operator's direction of 4 December 2026. Treat both as provisional until the ADRs are written.

- **Single-Chat (ADR-0093)**
  - Removes New chat, Past chats and Settings' Reset conversation.
  - The athlete keeps one continuous thread, with background compaction and structured memory.
- **30-second Plan Creation (ADR-0094)**
  - Replaces the 10-question intake, the "Did I read this right?" commitment loop and Edit answers.
  - The new flow is a goal, then a week pre-filled from intervals.icu, then optional one-line limits, then a live, editable preview.
  - Plan apply, sync and Plan Change keep working as they do today.

### Issue references

Local issues are linked to `docs/issues/` in the repository's usual form, such as [#435](../issues/435-races-sent-to-intervals-as-race-events.md). Pull requests link to GitHub.

## Summary

| Bucket | Shown in the app | Code read or issue only |
|---|---|---|
| 1. P0 Fix Now | 4 | 9 candidates that need one test or one measurement first |
| 2. Killed by Single-Chat | 2 | 2 |
| 3. Killed by 30-second Plan Creation | 2 | 2 |
| 4. P2 Polish or Defer | 9 | 10 code-read items, plus 27 open issues |

Bucket 1, in the order I would fix it:

1. **B1-1:** races go to intervals.icu as a one-hour workout (M).
2. **B1-2:** the Calendar hides the weekend below about 1100 px (S).
3. **B1-3:** an empty Activity review hides a failed sync (S).
4. **B1-4:** the Imperial setting has no effect on distance (M).

Already being fixed elsewhere, so not counted: the Calendar's date stepper puts "Plan details" between `<` and `>` (draft [PR #1403](https://github.com/yerzhansa/enduragent/pull/1403)).

---

## Bucket 1: P0 Fix Now

These are broken today, and both redesigns keep them.

### B1-1. Races go to intervals.icu as a one-hour "Ride" workout

- **Surface:** Calendar and Plan sync. The intervals.icu calendar and the athlete's head unit.
- **Issue:** [#435](../issues/435-races-sent-to-intervals-as-race-events.md), filed as a P2 feature. This audit raises it to P0, because every Plan with a race writes the wrong kind of event.
- **What happens:** when the race week is approved, the race is written in exactly the same shape as a training workout: a `WORKOUT` event, sport `Ride`, with a one-hour placeholder length. intervals.icu and the head unit then show a one-hour training ride named after the race, not a race.
- **Evidence:**
  - `J-race-card--1180-light.png`: the race "Local cycling event" on Sun 11 Jan shows "Race day · On intervals.icu".
  - The fake intervals.icu calendar received this, next to the week's three workouts:

    ```json
    { "dateKey": 19980111, "name": "Local cycling event", "sport": "Ride", "durationS": 3600 }
    ```

- **Where:**
  - `packages/coach/src/planning-calendar.ts:74-85`: `eventBody` always sends `category: "WORKOUT"` (line 81) with the placeholder `movingTime`.
  - `planning-calendar.ts:103-110`: `createBody` adds the sport `type`.
  - `packages/coach/src/plan-change-event-source-reader.ts:24`: the read side already knows `RACE_A`, `RACE_B` and `RACE_C`. Only the write side is missing.
- **Repro:**
  1. Seed an event Plan: `backend.seedActiveTraining({ goal: "event" })`.
  2. Set the civil date to race week, then run the calendar drain.
  3. Read `createMemoryPlanCalendar().creates`.
  4. The race entry has the same sport and placeholder length as the workouts.
  5. In the real app, approve the week that holds the race, then open the race date on intervals.icu.
- **Size:** M.
  - Send races as `RACE_A`, `RACE_B` or `RACE_C` with no placeholder length.
  - Clean up the placeholder text on the surfaces listed in [#457](../issues/457-pr-1329-lows.md), such as "1h 0m" in the Move dialog.
  - [#445](../issues/445-edited-race-copy-reads-hours-here.md) goes away with this fix.
  - Confirm one live `RACE_C` write, with the operator's yes, before merging.

### B1-2. The Calendar hides the weekend below about 1100 px

- **Surface:** Calendar.
- **What happens:** the week grid has a fixed minimum width of 820 px inside a sideways scroll area, so at common window widths the right-hand days are cut off.
  - The weekend usually holds the long ride and the race.
  - The 128 px week label column is not sticky.
  - With macOS overlay scrollbars, nothing on screen hints that more days exist.
- **Evidence (DOM probe and screenshots, active Plan):**

  | Window width | Days past the right edge | Screenshot |
  |---|---|---|
  | 1180 (default) | none | `B-calendar-active--1180-light.png` |
  | 1100 | none | `I-calendar--1100-light.png` |
  | 1040 | Sunday | `I-calendar--1040-light.png` |
  | 960 | Sunday, Saturday half cut | `I-calendar--960-light.png` |
  | 900 | Saturday and Sunday | `I-calendar--900-light.png` |
  | 760 (minimum) | Friday to Sunday | `B-calendar-active--760-light.png` |

  At every width from 760 to 900 px, Saturday's "Is this it?" Long ride card is off screen (`G-calendar-header--760-light.png` to `--900-light.png`).
- **Where:** `apps/desktop-renderer/src/ui/calendar/CalendarGrid.tsx:627-629`.
  - An `overflow-x-auto` wrapper holds a grid with `min-w-205` (820 px) and `grid-cols-[128px_repeat(7,minmax(0,1fr))]`.
  - At 760 px the page has about 536 px of room: a 184 px sidebar (`apps/desktop-renderer/src/app/Shell.tsx:51`) and `px-5` padding.
- **Repro:**
  1. Start from an active Plan.
  2. Open Calendar.
  3. Resize the window to 960 px wide. Sunday is gone.
  4. At 760 px, Friday to Sunday are gone.
- **Size:** S.
  - Let the seven day columns shrink below 820 px, for example by narrowing the label column under a breakpoint.
  - Or make the label column sticky and show that the grid scrolls.
  - This changes what the athlete sees, so it needs a Claude Design board first.

### B1-3. An empty Activity review hides a failed sync

- **Surface:** Activity review.
- **What happens:** a new athlete has no rides yet and their first sync fails. Activity review still says "No rides from the last 120 days yet. Rides from intervals.icu show up here after a sync."
  - There is no failure panel and no Retry on the page.
  - Only the sidebar footer says "Sync needs attention".
  - The page tells the athlete to wait for a sync that already failed.
- **Evidence:**
  - `K2-activity-empty-sync-failed--1180-light.png` and `--760-light.png`.
  - The DOM probe found 0 sync-failed panels on the page.
  - It happened in 2 of 2 runs.
- **Where:** `apps/desktop-renderer/src/ui/activity-review/ActivityReviewView.tsx:89-96`.
  - The empty branch (`ride === null`) renders only `PastedKeyNotice` and the empty copy.
  - `<SyncFailed />` (line 100) and `RefreshFailed` (lines 109-111) are rendered only in the branch that has a ride.
- **Repro:**
  1. Launch with no rides.
  2. Set `backend.syncFails = true`, then press the sidebar sync chip.
  3. Open Activity review.
- **Size:** S. Render `<SyncFailed />` in the empty branch too. Add an end-to-end test for the empty state with a failed sync.

### B1-4. The Imperial setting has no effect on distance

- **Surface:** Activity review and Calendar.
- **What happens:** Settings → Units says "Distance and body mass follow this setting" (`settings.units.detail`). After choosing Imperial:
  - ride stats and match facts still show kilometres ("24.0 km", "44.1 km");
  - Calendar ride cards still show kilometres ("55m · 24 km").
  - The Imperial toggle is a dead control for distance.
- **Evidence:**
  - `K1-activity-imperial--1180-light.png` and `K1-calendar-imperial--1180-light.png`.
  - Caveat: the fake backend has no units RPC, so the harness could not switch the toggle to Imperial.
  - So these screenshots show the km text, and the code below shows that no other text is possible for any units value.
- **Where:**
  - `apps/desktop-renderer/src/ui/activity-review/review-text.ts:72-78`: `distance` is always metres ÷ 1000 with `activity.review.stats.kilometres`.
  - `apps/desktop-renderer/src/ui/calendar/calendar-text.ts:76-79`: `kilometres` is always km.
  - The only reader of `settings.units` outside Settings is `apps/desktop-renderer/src/boot.ts:101`, which passes it to the training context.
  - [PR #1392](https://github.com/yerzhansa/enduragent/pull/1392) fixed re-reading the units after a failed read. It did not make any view use them.
- **Repro:**
  1. Settings → Units → Imperial.
  2. Open Activity review on any ride, then open Calendar.
  3. Both still show km.
- **Size:** M.
  - Thread the units value into both text helpers.
  - Add mile messages to the 17 catalogs.
  - Check body mass, which the same copy promises, wherever weight is shown.

### Bucket 1 candidates not yet shown in the app

Each of these would be Bucket 1 if one test, measurement or paid eval confirms it. None was reproduced in this audit.

| Item | What would make it P0 | How to prove it |
|---|---|---|
| Issue 421 (engine and prompt, P1) | Details stay in the local issue file. | The paid eval case named in the issue, on a cheap real model. |
| [#422](../issues/422-implausible-ftp-still-sets-watt-targets.md) (P1) | An implausible FTP (720 W at 64 kg) still drives watt targets. The 30-second flow pre-fills from intervals.icu, so a bad FTP goes into the Plan with even less friction. | The paid eval case `ftp-not-usable`. |
| [#469](../issues/469-full-ride-replan-still-holds-the-store.md) | Since [PR #1371](https://github.com/yerzhansa/enduragent/pull/1371), a routine sync that retires a ride deleted on intervals.icu can start a full ride rebuild with the store held (`packages/kernel/src/ingest/dedup-rekey.ts:317-342`, reached from `:729`). At the issue's 0.6–0.8 s per file, 250 stored rides hold the store for about 3 minutes, and Chat says "Couldn't reach the coach". | Measure one sync-retire rebuild on a large store. |
| [#433](../issues/433-sidebar-import-row-for-dropped-ride-files.md) | Dropped ride files import with no status, and the open page does not refresh (`apps/desktop-renderer/src/boot.ts:435-440`, `:302-308`). | My repro was inconclusive. Settings said "1 ride file imported", but neither Calendar nor Activity review listed the synthetic GPX rides, even after reopening (`R-01` to `R-05` screenshots). The file may have imported as a non-cycling ride, because the review reader keeps only `sport = 'cycling'`. Retry with a real FIT file. |
| Stuck change check via the queue (survivor of B2-1) | The Plan Change `busy` flag resets only when the epoch is unchanged (`apps/desktop-renderer/src/chat/controller.ts:1920`, `:1994`). The queue drain also moves the epoch (`:401-407`, `:1492-1507`). This trigger survives Single-Chat. | An end-to-end test that holds a change check while a queued message starts draining. |
| [#443](../issues/443-ride-file-data-can-stay-stuck.md) | A ride's file data stays stuck if an empty or changed streams row is ever stored (`packages/coach/src/ride-file-streams.ts:58-62`). | A test that stores an empty capture row. |
| [#460](../issues/460-pr-1331-lows.md) review 2 L1 | The Plan says 60 min while intervals.icu keeps 85, with no word (`packages/coach/src/plan-change-kept-edits.ts:255`). | A stub drain that refreshes only the `updated` stamp between Approve's read and the hand-back. |
| [#447](../issues/447-intervals-drain-paused-after-mac-sleep.md) | Waiting intervals.icu sends may not resume after the Mac wakes (`packages/coach/src/plan-calendar-drain.ts:295-309`; no `powerMonitor` resume hook for the drain). | A fake-clock test with a retry due during sleep. |
| Verdict and detail failures | A failed first verdict write leaves no verdict, no error and no button (`apps/desktop-renderer/src/activity-review/review-controller.ts:165-183`). A failed planned-against-done read makes the table vanish with no retry (`activity-review/ride-detail-controller.ts:88-94`). | Fail each RPC once in a hidden-app test. |

Outside the four surfaces: [#464](../issues/464-telegram-message-after-a-refused-pause-gets-no-reply.md) (Telegram, P1) is present on main and survives both redesigns.

---

## Bucket 2: Killed by Single-Chat (ADR-0093)

Do not fix these separately. The Single-Chat change removes them.

### B2-1. "Checking your answer…" sticks, and the composer stays disabled, after New chat is opened and cancelled

- **What happens:**
  1. The athlete asks for a Plan change from a workout card.
  2. While the change check runs, the athlete clicks New chat, then Cancel.
  3. When the check finishes, its result is dropped.
  4. "Checking your answer…" stays on screen. The composer and Send stay disabled until the app restarts.
- **Evidence:**
  - Fails in 2 of 2 runs:
    - `K3-01-check-held--1180-light.png`: the check is running and New chat is enabled.
    - `K3-03-state-after--1180-light.png`: 15 s after the check finished, the "Checking your answer…" text is still visible and the composer reports `disabled=true`. Send stays disabled after typing.
  - The control run passes in 2 of 2 runs:
    - `K4-control-after-release--1180-light.png`: the same hold and release without New chat shows the check card as expected.
- **Where:**
  - `apps/desktop-renderer/src/chat/controller.ts:1920` and `:1994`: `busy` resets only if `epoch === previewEpoch`.
  - `:2780`: `openNewConversation` does `epoch += 1`.
  - `:260-271`: `canOpenNewConversation` ignores the Plan Change `busy` flag.
  - Settings → Reset conversation calls the same path (`ui/settings/ApplicationSection.tsx:226-233`).
- **Why Bucket 2:** the trigger shown in the app is New chat. The code shows Settings → Reset conversation takes the same path, which was not run. Single-Chat removes both.
- **Watch-out for the Single-Chat PR:** the epoch gate stays, and the queue drain is a second trigger (see the Bucket 1 candidates). The Single-Chat change should reset `busy` in `finally` no matter the epoch, and add one test for it.

### B2-2. Past chats shows raw "1998-08-01 00:00 UTC" timestamps

- **Evidence:** `A-past-chats-one--1180-light.png` and `--760-light.png`.
- **Where:** `apps/desktop-renderer/src/ui/archive/copy.ts:29-43`. `archiveTimestampCopy` slices the ISO string and always says `UTC`, rather than formatting the athlete's local date.
- **Why Bucket 2:** the whole Past chats page is removed.

### Code read or issue only

- [#467](../issues/467-memory-save-resends-saved-messages-after-a-restart.md) (conditional): after a restart, the next memory save resends everything already saved. The save watermark is in memory only (`packages/engine/src/agent/coach-agent.ts:345`, `:694`, `:1038`).
  - It is removed only if ADR-0093's background compaction replaces the 80% soft-threshold save.
  - If that save stays, one never-reset thread sits above 80% far more often, and this moves to Bucket 1.
- [#223](../issues/223-desktop-parity-session-reset-new-conversation-start-equivalent.md): the New conversation parity file. The feature shipped and is now being removed. Give it a Status line.

The surfaces this bucket removes, for reference:

- the New chat dialog (`A-new-chat-dialog--1180-light.png`);
- Past chats (`A-past-chats-empty--1180-light.png`);
- Settings → Danger → Reset conversation.

---

## Bucket 3: Killed by 30-second Plan Creation (ADR-0094)

Do not fix these separately. The 30-second Plan Creation change removes them.

### B3-1. The intake is 10 questions, not 9

- **Evidence:** `E-q1-goal--1180-light.png` shows "Plan creation · question 1 of 10" and "0 of 10 answered".
- **Why it matters:** this is not a bug. ADR-0094 should describe the intake it replaces as 10 questions.

### B3-2. At 760 px the question card's Continue button sits under the composer

- **Evidence:** `E-q4-availability--760-light.png`.
  - On question 4, the three answer rows and the "Longest ride in hours" field push Continue below the composer. Only its top edge shows.
  - The header subtitle cuts off at "3 of 10 answered. N…".
- **Where:** `apps/desktop-renderer/src/ui/chat/PlanCreationQuestionCard.tsx` docked above the composer (`ui/chat/PlanCreationCards.tsx:260-348`).

### Code read or issue only

- **The "Finish the correction above" placeholder is never translated.**
  - It is set at `apps/desktop-renderer/src/state/adapters/chat.ts:678-682` when a commitment check is docked.
  - `ui/chat/copy.ts:78-81` maps only "Finish the Plan question above" and "Message your coach".
  - It shows in English in every locale.
- **[#441](../issues/441-edit-answers-keeps-old-ftp-after-sync.md):** Edit answers keeps the old FTP after a sync. It is already fixed by [PR #1338](https://github.com/yerzhansa/enduragent/pull/1338) (`apps/desktop-renderer/src/page-wiring.ts:25`). Close it.

---

## Bucket 4: P2 Polish or Defer

### Shown in the app

| # | Finding | Evidence | Where | Size |
|---|---|---|---|---|
| B4-1 | Plan details progress counts only finished workouts. A 12-workout Plan reads "2 of 4 workouts done or done differently, 1 missed, 1 to confirm." This is [#437](../issues/437-plan-progress-counts-undated-workouts.md), wider than filed: it affects every Plan, not only flexible ones. Raise to P2. | `B-plan-details--1180-light.png` | `apps/desktop-renderer/src/ui/calendar/PlanDetailsSheet.tsx:72-89`: `total = done + missed + toConfirm` (line 87), so `planned` workouts are never counted. | S |
| B4-2 | The change preview lists a past week that does not change: "Week 1 · 290 min → 290 min" while today is in week 2. | `C2-change-preview--1180-light.png` | `apps/desktop-renderer/src/ui/chat/PlanChangeCards.tsx:140`, `:187-188`: every week number in the before and after totals gets a row, changed or not. | S |
| B4-3 | While a Plan change is pending, the Calendar does not mark the workouts it would touch. | `C2-calendar-change-pending--1180-light.png` | `apps/desktop-renderer/src/ui/calendar/CalendarGrid.tsx` | M (needs a design) |
| B4-4 | Chat shows "Open Calendar" twice: in the page header and at the bottom of the Training context panel. | `B-chat-active--1180-light.png`, `K3-03-state-after--1180-light.png` | `apps/desktop-renderer/src/ui/chat/ChatView.tsx:473` (`chat.planChange.openPlan`) and `ui/chat/TrainingContextPanel.tsx:186` (`chat.trainingContext.openPlan`) | S |
| B4-5 | Activity review at 760 px: the planned-against-done table scrolls sideways, and the stats grid wraps "Not recorded" over two lines. | `B-ride-as-planned--760-light.png` | `apps/desktop-renderer/src/ui/activity-review/RideList.tsx:110` (232 px list beside the detail) | S |
| B4-6 | The empty Activity review offers no Sync action, only "show up here after a sync". | `A-activity-empty--1180-light.png` | `ActivityReviewView.tsx:89-96` | S (pairs with B1-3) |
| B4-7 | At 760 px the sidebar's sync-failure footer wraps to five lines. | `F-activity-sync-failed--760-light.png` | the sidebar sync footer | S |
| B4-8 | Plan details copy uses internal jargon: Replace Plan "comes to you as one Change Set". | `B-plan-details--1180-light.png` | `plan.calendar.details.replaceBody`. "Change Set" also appears in the Approve sheet captions and `syncTomorrow`. | S |
| B4-9 | Goal and event sources read "Intervals.icu event": the brand is capitalised and the label is never translated. It is a backend string, so it outlives the intake. | `E-q1-goal--1180-light.png`, first goal option | `packages/coach/src/goal-event-candidate-source.ts:19`, `plan-library-operations.ts:122`, `plan-change-operations.ts:562` | S |

### Code read only (not shown in the app)

- **The check card and change editor are hard-coded English.**
  - "Checking your answer…", "You wrote", "Change it", "Back", "Continue", the day names and the rule texts.
  - Where: `apps/desktop-renderer/src/ui/chat/AnswerCheckCard.tsx:17-189` and `ui/chat/PlanChangeCards.tsx:329-376`. The catalog already has `chat.planCreation.youWrote`, `iUnderstood`, `changeIt` and `skipForNow`.
  - The Plan Change call site survives both redesigns.
- **"This Change was updated" and every other Approve-outcome notice are English only.**
  - This is [#448](../issues/448-updated-change-notice-hard-coded-english.md), wider than filed.
  - Where: `apps/desktop-renderer/src/calendar/coach-change-controller.ts:13-15`, and `chat/controller-helpers.ts:419-431` and `:456-468`.
- **Planned-against-done chart labels at 760 px.**
  - The 720-wide SVG scales 12 px text to about 5 px.
  - Where: `apps/desktop-renderer/src/activity-review/ride-chart.ts:7-13` and `ui/activity-review/RideChart.tsx:40-43`.
  - The existing layout spec covers only 1180 and 960, so this is unverified.
- **The Plan details error says "Try again." but there is no button** (`ui/calendar/PlanDetailsSheet.tsx:259-269`).
- **The season strip truncates "Race 12 Jun" and the week dates** on Plans of 13 weeks or more (`ui/calendar/SeasonStrip.tsx:23-50`).
- **Race chart time labels overlap** for races under 2 h at 760 px (`ui/activity-review/RaceChart.tsx:113-121`).
- **Header and match-card buttons run off at 760 px** in fr, es, pt-BR and de (`ui/Page.tsx:79-85` and `ui/activity-review/RideDetail.tsx:149-174`).
- **A refused workout note save drops the typed note silently** (`calendar/note-controller.ts:90-101`).
- **After a failed week send is dismissed with Not now, there is no manual resend.** The server drain retries later (`ui/calendar/ApproveSheet.tsx:339-346`, `ui/calendar/WorkoutSheet.tsx:37-39`).
- **"Is this it?" on the Calendar opens the workout sheet, which cannot answer it.**
  - The matched ride's own card is hidden (`calendar/grid.ts:68-100`, `ui/calendar/CalendarGrid.tsx:213-224`).
  - Activity review can answer it.

### Open issues sorted here

These are open issues that survive both redesigns but are polish, features or cleanup:

- Calendar:
  - [#432](../issues/432-plan-details-change-this-plan.md)
  - [#436](../issues/436-workout-card-step-chart.md)
  - [#442](../issues/442-plan-history-has-no-ftp-lines.md)
  - [#445](../issues/445-edited-race-copy-reads-hours-here.md) (goes away with B1-1)
  - [#446](../issues/446-new-plan-held-behind-failed-cleanup-not-explained.md)
- Activity review:
  - [#444](../issues/444-write-again-shows-old-verdict-without-writing-line.md)
  - [#449](../issues/449-next-ftp-test-line-with-no-workout-left.md)
  - [#450](../issues/450-ride-list-says-done-differently-while-waiting.md)
- Chat:
  - [#465](../issues/465-slow-reply-shows-interrupted-while-the-coach-still-writes.md)
  - [#466](../issues/466-retry-stays-offered-while-the-interrupted-run-finishes.md) (expect a conflict with open [PR #1399](https://github.com/yerzhansa/enduragent/pull/1399))
- Lows lists from earlier PRs:
  - [#451](../issues/451-pr-1320-lows.md) (likely fixed; recheck once)
  - [#452](../issues/452-pr-1325-lows.md)
  - [#453](../issues/453-pr-1321-lows.md) (its Zone 1 contrast needs a `tokens.css` decision)
  - [#454](../issues/454-pr-1326-lows.md)
  - [#455](../issues/455-pr-1324-lows.md)
  - [#456](../issues/456-pr-1322-lows.md)
  - [#457](../issues/457-pr-1329-lows.md) (its placeholder items go with B1-1)
  - [#458](../issues/458-pr-1328-lows.md)
  - [#459](../issues/459-pr-1323-lows.md)
  - [#460](../issues/460-pr-1331-lows.md) (except review 2 L1, a Bucket 1 candidate)
  - [#462](../issues/462-activity-review-lows-across-prs.md)
- Cleanup and other:
  - [#438](../issues/438-remove-engine-plan-chat-mode.md)
  - [#439](../issues/439-gpx-course-parser-left-after-6d.md)
  - [#440](../issues/440-request-repository-unused-methods.md)
  - [#461](../issues/461-pr-1330-lows.md) (its L3 is a lost test on a live data path)
  - [#463](../issues/463-setup-attention-subtitle-contrast.md) (needs a token decision)
  - [#468](../issues/468-quiet-sync-reask-waits-for-the-sign-in-recheck.md) (can't happen on main until [PR #1398](https://github.com/yerzhansa/enduragent/pull/1398) lands)

---

## Checked and not counted

- **The coach's verdict and lap reading finish on their own.** "Writing the coach's verdict…" and "Reading the laps…" were gone within 30 s, after one verdict request (`H-ride-as-planned-after-30s--1180-light.png`).
- **The change card's Cancel and Apply to Plan are reachable** above the composer at full scroll, at 1180 and 760 (`I-change-card-max-scroll--*.png`).
- **"Did I read this right?" showing above the athlete's message is a harness artifact.** Every fixture timestamp is in 1998, and the timeline orders by time (`C2-did-i-read-this-right--1180-light.png`). It was not confirmed with real clocks.
- **The Activity review header fits at 760 to 900 px.** The probes found no off-screen control (`G-activity-header--*.png`), and `page-header-narrow.spec.ts` passes. [#434](../issues/434-activity-review-header-cut-off-at-760-860.md) is fixed by [PR #1340](https://github.com/yerzhansa/enduragent/pull/1340).
- **End Plan stays enabled after "The Plan changed meanwhile".** The copy tells the athlete to reopen Plan details, and the `plan-close-history` spec expects this, so it is by design.
- **The sync-failed states on Calendar, Chat and a ride with no Plan** show the failure and Retry as designed (`F-*.png`), apart from B4-7.
- **The race week Calendar and race card render correctly** (`D-*.png`), apart from what B1-1 writes to intervals.icu.

## Issue housekeeping

- Close or mark fixed:
  - [#434](../issues/434-activity-review-header-cut-off-at-760-860.md) ([PR #1340](https://github.com/yerzhansa/enduragent/pull/1340))
  - [#441](../issues/441-edit-answers-keeps-old-ftp-after-sync.md) ([PR #1338](https://github.com/yerzhansa/enduragent/pull/1338))
- Recheck once, then close: [#451](../issues/451-pr-1320-lows.md) ([PR #1338](https://github.com/yerzhansa/enduragent/pull/1338) F2).
- Tick off the Ask-draft item in [#462](../issues/462-activity-review-lows-across-prs.md) ([PR #1342](https://github.com/yerzhansa/enduragent/pull/1342)).
- Update:
  - [#437](../issues/437-plan-progress-counts-undated-workouts.md): every Plan, not only undated workouts.
  - [#448](../issues/448-updated-change-notice-hard-coded-english.md): all Approve notices; `UPDATED_NOTICE` is at line 13, not 14.
- Add a Status line to the parity files 223 to 233. Most of these features have shipped.

---

## Screenshots

### Bucket 1

B1-1: the race card says "On intervals.icu". The race was written in the same shape as a workout.
![J-race-card--1180-light.png](https://github.com/user-attachments/assets/1d90b456-35f4-4c40-a5b3-fdd7c1561da5)

B1-2: the Calendar at 1040, 960 and 900 px wide, then at 760 px.
![I-calendar--1040-light.png](https://github.com/user-attachments/assets/4a6bb759-1f41-4f36-952c-1bfc6d61a53e)
![I-calendar--960-light.png](https://github.com/user-attachments/assets/f2f4c6df-3d0b-4648-a154-c6784015999e)
![I-calendar--900-light.png](https://github.com/user-attachments/assets/d65d0e5e-2fd8-4aca-8365-cbb884db7fc0)
![B-calendar-active--760-light.png](https://github.com/user-attachments/assets/1c0fb426-6e16-4e38-a980-ea9b5031195a)

B1-3: an empty Activity review after a failed sync. Only the sidebar shows the failure.
![K2-activity-empty-sync-failed--1180-light.png](https://github.com/user-attachments/assets/5b3b1ade-b115-440f-a93a-cd1ae020a27e)

B1-4: distance in km on Activity review and Calendar. The code has no other unit.
![K1-activity-imperial--1180-light.png](https://github.com/user-attachments/assets/2f8dec05-b0f0-4944-bc13-49cb090ea919)
![K1-calendar-imperial--1180-light.png](https://github.com/user-attachments/assets/0b4b4463-c09b-48fb-b893-13d959dde73a)

### Bucket 2

B2-1: the change check is held, then New chat is opened and cancelled. "Checking your answer…" sticks and the composer stays disabled. Last is the control run without New chat.
![K3-01-check-held--1180-light.png](https://github.com/user-attachments/assets/b9c76384-5d58-41cb-b98b-899c678012a6)
![K3-03-state-after--1180-light.png](https://github.com/user-attachments/assets/af3229b1-1594-490e-9b51-db82912e64de)
![K4-control-after-release--1180-light.png](https://github.com/user-attachments/assets/0cd79937-78ef-475c-979b-58a5fe15e160)

B2-2: Past chats shows a raw UTC timestamp.
![A-past-chats-one--1180-light.png](https://github.com/user-attachments/assets/3e752b09-0ea3-4942-8435-e2a333990408)

### Bucket 3

B3-1 and B4-9: the intake has 10 questions, and the "Intervals.icu event" label.
![E-q1-goal--1180-light.png](https://github.com/user-attachments/assets/3cfbd074-99f8-4fbf-8d0a-4a9476dfcd4a)

B3-2: at 760 px, Continue sits under the composer.
![E-q4-availability--760-light.png](https://github.com/user-attachments/assets/4957efda-45d2-4418-a5fc-fc5f1bee8f14)

### Bucket 4

B4-1 and B4-8: Plan details progress reads "2 of 4" for a 12-workout Plan, and uses "Change Set" jargon.
![B-plan-details--1180-light.png](https://github.com/user-attachments/assets/7b6db7b8-ca07-4ad1-80b8-303c4c369a19)

B4-2: the change preview lists a past week that doesn't change ("290 → 290").
![C2-change-preview--1180-light.png](https://github.com/user-attachments/assets/de9bf02c-38c1-4387-ac95-7fb139e5950c)

B4-3: the Calendar while a change is pending.
![C2-calendar-change-pending--1180-light.png](https://github.com/user-attachments/assets/65dda6c5-370d-472c-84fa-eb454a72c31f)

B4-4: "Open Calendar" shows twice in Chat.
![B-chat-active--1180-light.png](https://github.com/user-attachments/assets/07ffeacc-6e96-4a67-b05c-81f999ad3ec1)

B4-5: Activity review at 760 px.
![B-ride-as-planned--760-light.png](https://github.com/user-attachments/assets/8af49eb8-14a9-40fc-b6f5-be4fca930e6c)

B4-6: the empty Activity review has no Sync action.
![A-activity-empty--1180-light.png](https://github.com/user-attachments/assets/9e3bbd56-7b97-4e7e-87af-9403d5620b1a)

B4-7: at 760 px, the sidebar's sync-failure footer wraps to five lines.
![F-activity-sync-failed--760-light.png](https://github.com/user-attachments/assets/6ec496f5-b362-4cca-8747-ed20af8d194c)
