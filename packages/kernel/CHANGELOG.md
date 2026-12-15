# @enduragent/kernel

## 0.3.7

### Patch Changes

- 8379036: User-facing: Sync no longer stops with "Sync needs attention" after you change an activity's start time in intervals.icu.

## 0.3.6

### Patch Changes

- 4366fc1: User-facing: Sync now recovers by itself when intervals.icu updates your sport settings or ride streams in place, instead of stopping with "Sync needs attention".

## 0.3.5

### Patch Changes

- d86d67a: User-facing: Chat is rebuilt. Send messages at any time, even while the coach replies; they wait in view and go in order.
  User-facing: Workouts, Plan changes and questions now appear as cards in the conversation, and nothing changes until you press a button.
  User-facing: Search, jump to a date and the / menu are gone from Chat.

  Release 1 of spec 004 (desktop Chat simplification). Removes the old Chat window, its queue and answer-box requests, the switch between the two Chats, the short-lived full form of `plan.list`, and the old Chat's texts from every catalog.

## 0.3.4

### Patch Changes

- 823471e: User-facing: Deleting part of your chat history soon after updating no longer stops the coach from saving notes from your older chats, and no longer makes it save notes it already had.

  Fixes TL-4 of `verify-desktop-coach-timeline` (ADR-0093 option A). `repository.erase` raises `flushed_through_seq` only to just below the first kept entry in (`flushed_through_seq`, `origin_seq`) that a flush reads, instead of always to `origin_seq - 1`. `readFlushWindow` now skips migrated history up to `readLegacyFlushedThroughSeq`, the newest migrated legacy boundary above the first live entry, instead of the newest boundary at or after `origin_seq`, which Delete history moves.

- aad7b39: User-facing: Delete history now also removes Plan Change cards and their Undo from Coach, and they stay gone after a restart. Your Plan on the Calendar does not change.

  Fixes chat QA finding 27 (2026-12-08):

  - `plan.list` reports `conversationErasedChangeIds`: the active Plan's Changes that were settled (applied, cancelled, superseded or stale) before the conversation erasure cut-off on disk. `readErasedBeforeMs` takes the latest cut-off across every `coach_timeline_erasure` row; Delete everything covers up to the moment it ran.
  - Coach drops those Changes' cards and receipts. A Change still pending at the erase stays, even once it is applied later. The Plan keeps every Change, so supporting events, Undo context and the Calendar are unchanged.
  - After a delete, the renderer clears the stale Plan Change notice, error and focus request, and rereads the Plan library alongside `historyErased()`.

## 0.3.3

### Patch Changes

- da9ccd8: User-facing: The coach keeps up with long conversations without slowing your replies. Older parts of the chat are summarized in the background while you are away, so a long conversation never makes you wait, and the coach can still recall what you said weeks ago. Each reply also sees your last 14 days of training, with each ride's load, and your Plan's workouts for the next 7 days.

  ADR-0093 slice 4. A per-daemon background job compacts the desktop conversation into dated episodes (`coach_context_episode`), keeps the 6 newest turns word for word, flushes memory first and stores the flush watermark in SQLite. A new athlete message aborts the job, which runs again after the reply. After three failed summaries it writes a digest with no model call, and it makes at most 12 model calls a day, counted from the usage ledger so a restart does not reset the count. The training block lists the active Plan's workouts for the next 7 days, the same ones the Calendar shows, and each stored ride's load. Telegram and the terminal app keep their turn-time trim.

- 5f34b2b: User-facing: The coach now tells you on the Coach page when you missed yesterday's workout, with buttons to move, drop or swap it. On the first day of a new Training Week, a week review shows last week's workouts, time, load and form with a short note and next week's main workouts. If intervals.icu stops syncing or stops accepting your sign-in, a card says so and offers Sync now or Sign in again, and it turns into a one-line note once syncing works again.

  ADR-0093 slice 5b. After each sync the daemon posts the sync-problem card or its `synced-again` receipt, then the week review (written by the new week-review prompt, with a plain fallback) and the missed-workout card. Morning checks and missed-workout cards left unanswered collapse to one line once their day ends.

- 697d52b: User-facing: The coach now speaks first on the Coach page. After a ride syncs, a ride debrief shows its load, power and heart rate with a short note and a button to open the Activity review. On a day with a planned workout, a morning check shows your HRV, sleep, form and resting heart rate: Ride as planned answers it, and Make it easier puts a request in the message box for you to send. A change to one workout now shows as a short card with Approve and Not now, and each answered card shrinks to a one-line note.

  ADR-0093 slice 5a. The daemon posts `card` entries to the SQLite timeline (migration 049 records synced ride verdicts, at most three a day) and the new `answerCoachCard` call resolves them without a model turn. The renderer reads new entries after each sync, after each answer, on opening the Coach page and every 15 seconds while it is open.

- 11e4f88: User-facing: You can search your whole conversation with the coach. Press ⌘F (Ctrl+F on Windows) or the search button on the Coach page, type a few words, and move between matches with Enter or the arrows; each match is highlighted where it was said, however far back. The calendar button next to it jumps to any day you talked with your coach. The coach can now look up what you said earlier too.

  ADR-0093 slice 3. Migration 048 adds a contentless FTS5 index of the desktop timeline, filled in the same transaction as each entry and backfilled once; erased entries are never returned. New daemon calls `searchTimeline` and `listTimelineDays` reach the renderer through main and preload. The renderer can load a window around a match or a day and load newer pages below it. The engine gains a read-only `conversation_search` tool for the desktop chat; it answers "unavailable" in other chats.

- d0bda49: User-facing: The Coach page now holds your whole conversation in one timeline. Scroll up to reach your first message, with a divider for each day and each Training Week. Past chats is gone: your earlier conversations now sit in the same timeline. Settings › Conversation & time shows how many messages are kept on this computer and lets you delete history older than 90 days, older than a year, or all of it.

  ADR-0093 slice 2. The renderer reads `getTimelinePage` from the daemon's SQLite timeline and loads earlier pages as the athlete scrolls up. The new `getConversationHistory` call counts the saved messages for Settings. The archive calls, the Past chats page and its `archive` usage event are removed.

- b7f362c: User-facing: Today's workout on the Calendar has Life happened: cut it to 45 minutes, skip it, or say you are tired or sick and keep the next days easy until you feel better. Each change goes to intervals.icu at once and has one-tap Undo, and Main Chat shows a one-line receipt for it.

  ADR-0094 slice 4. Tapping today's Active Plan workout opens the Life happened popover (Workout details opens the sheet the card opened before). A tap applies through the `plan.calendar` `life-happened` action; a workout edited in intervals.icu asks first and approves with replace-edits. Keep it easy and I feel better go through `plan_change.preview` and `plan_change.apply`. New usage events `life_happened_applied`, `life_happened_undone` and `keep_it_easy_decided` are listed in Settings › Privacy and in the privacy guide.

- b3ac851: User-facing: If a race you picked moves in intervals.icu before you finish your Plan, the Draft now uses the new date and says it changed.

  Fixes local issue 472. Reading the Plan creation card now matches each stored race to the synced race with the same intervals.icu id and takes its current name, date and priority, so the Draft rebuilds and `plan_creation.activate` returns `draft-changed` for a moved race. New creations store the intervals.icu id with each race; races without one, and races intervals.icu no longer lists, keep their stored values.

## 0.3.2

### Patch Changes

- 129aee6: User-facing: If the app's stored copy of a ride you attached in Chat goes missing, Retry on that message now uses the ride that was already imported instead of failing.

  The startup attachment check fails an attachment whose stored file is missing only while the attachment is still in flight. Attachments that are already `imported` or `sent` keep their status, because the status table treats `sent` as terminal and an imported ride no longer needs its file.

## 0.3.1

### Patch Changes

- 3913ace: User-facing: Plan Changes no longer say they are paused right after a sync just because you have not ridden for a day or more, and a workout you skipped now shows Missed after the next sync instead of staying "Not synced yet" until your next ride.

  The last successful intervals.icu sync is now read from the reference capture's coverage commit (`training_history_coverage_commit`, `authority_kind = 'reference-capture'`, stamped with the capture's start time), not from the newest activity snapshot's `archive_epoch_s`, which is the ride's start time. Both the Plan Change pause (ADR-0051, 24 hours since the last successful sync) and the calendar's Missed / "Not synced yet" (ADR-0050, a sync that started after the day ended) read it. Activity review's "Last checked" reads the same value.

- 0b75ad8: User-facing: After you end a Plan, the Calendar says how many workouts were removed from intervals.icu and how many you kept, and shows the kept ones on their days. The workout card's coach button now reads "Ask the coach to change your Plan" and starts a request about that weekday's rides.

  The End cleanup now stores its counts on its `plan_reconciliation_job` (migration 046: `removed_workouts`, `kept_workouts`). Each try adds the events it deleted, so a retry after a partial failure still reports the full number, and the verified try records how many copies it released as the athlete's own. A released copy now remembers the day, name and length intervals.icu held (`lastSeen`), and the Calendar read returns `endedPlan` (counts once the cleanup is verified, plus the kept workouts in range) while the latest closed Plan was ended and no Plan is active. The workout card's draft names the weekday ("Please change my Thursday rides:") so the request fits the Plan Change grammar's weekday changes; the grammar itself is unchanged.

- c5772a1: User-facing: Activity review shows a ride's average power from intervals.icu, and the coach's verdict now reads it. Before, average power always said "Not recorded", and a verdict could say no power was recorded for a ride with power.

  The training-history reader took a ride's average power from `average_watts` and its energy from `kj`. intervals.icu's activities endpoint sends neither: it sends `icu_average_watts` and `icu_joules`. The reader now prefers `icu_average_watts` and `icu_joules / 1000`, and falls back to `average_watts` and `kj` for payloads that carry only those. `ActivitySchema` now declares `icu_average_watts` and `icu_joules`. The coach's training-history tool gets the same average power and energy.

- 3ee5d21: User-facing: A ride you delete on intervals.icu now disappears from the app, with its verdict and note, once a sync confirms it is gone; deleting many at once can take a few syncs, and the verdict and note stay in your saved data and export. A ride you typed in again shows once, a ride you moved to another date stays on that date, and rides older than 84 days stay.

  Each sync's reference capture lists intervals.icu activities for its 84-day window in one request. `inventoryActivityWindow` calls that list complete only when it is an array and every row carries an id. When it is complete, `capture.ts` calls `reconcileConfirmedWindow` as its last store step, after the import and the store transaction. It reads the stored intervals.icu records dated in the window (`session.local_date_key`) that the list no longer has (`missingFromUpstreamList`, `missingFromList`), and asks `GET /api/v1/activity/{id}` about at most `MAX_ACTIVITY_CHECKS` (8) of them (`activityChecks`, which starts at a record picked from a hash of the capture time, so records whose checks keep failing do not hold back the same others every sync); the rest wait for a later sync (`upstream_window_checks_deferred`). Only a 404 JSON answer `{"status":404,"error":"Activity <id> not found"}` for that same id counts as deleted. The reconcile (`reconcileUpstreamWindow`) takes those ids as an explicit `deletedExternalIds` set, and `planRetirement` retires only missing records in that set, with a row in the new `source_record_retirement` table (migration 045). There is no empty-list or mass-retirement guard: deleting every ride in the window, or most of it, leaves over one or more syncs. A 200 answer for that id keeps the record and imports the activity on its current date (`landPresentRides`); an answer that cannot be stored keeps the record on its old date (`upstream_window_moved_ride_not_stored`). Any other status or a 404 of another shape keeps that record for this sync and asking goes on with the next id; a 429, a request error, a timeout or the request budget keeps the record and stops asking (`upstream_window_retirement_unconfirmed`). The check reserves the 4 requests the analytics curves need before it asks, so it never starves `refreshCurves`. A reconcile that throws is caught (`upstream_window_reconcile_failed`, with the error name only): deleted rides stay for this sync, and the capture, its sidecars and its manifest still complete. Any import that carries a retired id (a capture list, a platform record from the history audit, or bulk FIT evidence for that id) deletes its retirement in that import's own rebuild; a local file with the same bytes is not such an answer. A reconcile that changes anything runs the global replan, which leaves retired records, and bulk FIT files whose every id is retired, out of the derived rows. Every rebuild and every import (`importArtifactsSettlingRides`) then settles ride state by candidate: live rides are placed first, and a ride whose key changed takes its verdict, note and plan match to its new key when no other ride keeps or claims it; a ride that left loses its file reads and plan match, so the planned workout can be matched again, and its verdict and note are kept aside in the new `parked_ride_review` table with its candidates, never deleted. A kept-aside note lands only on a key no live ride keeps or claims and that holds no rows, the latest kept-aside note first (`landingParkedReviews`), so it never hides the note on a ride intervals.icu still lists. A deleted ride's file uploaded again in the same sync takes its verdict and note. Every later rebuild honours the retirement table, and an import that carries a retired id, or a file with a retired file's bytes, takes the full rebuild. The global replan module is split into source rows, caches, orphan reports, cluster planning and materialize modules. The `verify-intervals-sync-model` skill gains a `RideRetirement` TLA+ model with ten rules.

## 0.3.0

### Minor Changes

- 5b012df: User-facing: When your old Plan's workouts can't come off intervals.icu, the Calendar says so in a banner with how many are still there, the time and the reason, and nothing from your new Plan is sent until they are gone. This now also covers a Plan you ended, and Retry or Open intervals.icu lets you clear them.

  The banner takes the place of the old Plan library's Retry calendar. It shows after the first failed background try (`CLEANUP_BANNER_AFTER_FAILURES`), or after Not now in the Approve sheet's Removing failed state, and stays until the old Plan's cleanup is done. While the app is open, the calendar drain tries a failed cleanup again 15 minutes after each failed background try, five tries in all; a Retry or Approve is one extra try that doesn't use one of them up, and moves the next one to 15 minutes after it only when that try was already due. The same timer tries a failed send of the active Plan's weeks again 15 minutes after each failure while it is under its five-failure budget, whether a Change or a week that fell due by itself sent it, and never waits less than a second. The budget only stops the timer: a sync, an Approve or another change from the athlete still tries the send. A workout already gone from intervals.icu when the cleanup deletes it counts as removed. A Plan library read no longer kicks the drain. The open Calendar re-reads every 15 seconds while the banner shows, so a background try that fails moves its time on and one that works removes it. Retry calls `plan.calendar` `send-again`, follows the cleanup with the Approve sheet's status lines, and sends the new Plan's due weeks. The Calendar read gains `oldPlanCleanup`, with whether the old Plan was replaced or ended, also when no Plan is active. A failed cleanup records how many workouts it could not remove, whether intervals.icu refused the change or did not answer (none when the error was the app's own), and when its last background try failed, in three new `plan_reconciliation_job` columns (migration 043). English only so far.

- 8f35038: User-facing: The coach's verdict on a ride now reads its planned steps against what you did, your FTP and your note for the coach on that workout, and waits for a recorded ride's file, asking intervals.icu for it when you open the ride or press Check now. If the file still hasn't arrived 3 days after the ride, the coach writes from the ride's summary, and a verdict written before the ride's file or laps arrived says so.

  The verdict's facts gain `ride.recorded`, `matched.comparison` (the ride's FTP, the whole ride, and either the laps against their planned steps with the app's own length and power judgements, the planned steps when only the whole ride is compared and why, or the share of time in the workout's heart-rate zones) and `matched.noteBeforeRide`, the confirmed Plan Workout's note, read on every write. The ride's own note is `noteAfterRide` and still joins only on Write again. The steps and laps are left out past 300 steps. The prompt keeps the rule against invented numbers, the 2 to 4 sentence reply and the output caps, and lets the coach say what the ride means for the next workout without naming a day, a date or a workout.

  A ride with an intervals.icu record that wasn't typed in, and with no stored streams, answers `blocked: "waiting-for-file"` and Activity review shows "Waiting for this ride's file" in place of the comparison. A sync stores streams only through the reference capture, which skips gravel, mountain-bike and e-bike rides and rides outside the 12 newest of the last 21 days, and through the bulk FIT lane, which runs only on a sync the app starts. So the new `check-file` action asks intervals.icu for that one ride's streams (`/api/v1/activity/{id}/streams.json` with the capture's stream types) through `RideFilePort.streams`. The port closes a non-2xx answer without reading it and stops reading past the sync's 64 MiB JSON limit. Every 200 answer that parses is archived at the ride's start, empty ones included. One with time data is also landed as `streams:{id}`, exactly as the capture lands it, and is never written over. Activity review runs the check when it shows a waiting ride, on Check now (which also runs a sync), and again whenever a later sync has run. While the card shows, the page reads the ride again from the app every minute, with no request to intervals.icu, so the card gives way once a sync or a check lands the streams. "Last checked" is the later of the ride's last answered check and the last reference capture.

  Migration 044 adds `ride_stream_check` (when the review first waited, and when intervals.icu last answered a check). When a check answered at least 3 days after the ride started finds no time data, the ride is `summary-only`: the card goes, the comparison shows the "average power but not its power over time" line, and the verdict is written from its summary with `recorded: "file"`. A failed check, including missing credentials, isn't an answer, so the ride keeps waiting. A verdict kept from the summary while the ride's data is now `file` or `laps` has the marker `file-arrived` and the line "Written before this ride's file arrived. Write again to use it."; this also covers a typed-in ride that a device record with streams joins later, whose Write again is no longer hidden. A verdict written after the athlete opened the ride while it waited reads "once its file arrived". When the wait was given up, it reads "when you opened this ride again" if the ride first waited within its 3 days, and "when you first opened this ride" if it was first opened after them.

  The verdict stores what it read (`summary`, `file` or `laps`) and whether it read the workout note, also in migration 044. A verdict kept before 044 has no stored source. It counts as read from the file without laps when the ride has stream data, so it gets the laps line once the laps line up, and from the summary otherwise. Once the steps line up by lap and the kept verdict didn't read them, its marker is `laps-arrived` and the page says "Written before this ride's laps arrived. Write again to use them." The meta line names "your note before the ride", "your note after the ride" or "both your notes"; 4b's "your note" is now "your note after the ride". The athlete's own imported file counts before a typed-in intervals.icu record of the same ride.

  The first write waits up to 30 s while that ride's laps are being read, so the verdict usually reads them. That write is held in memory and saved, with its reply counted, only when the model is called, so a quit during the wait leaves the verdict unwritten and counts no reply. The wait's timer is cleared when the read fails. The coach-text machine and its TLA+ model gain the waiting, laps and file states and a given-up wait; `TheLapsArrive` needs a Plan Workout match; `KeptTextIsHonest` breaks for a summary verdict kept on a ride with a file before the wait was given up, and for a missing laps or file line.

### Patch Changes

- e9a83f0: User-facing: This update includes security fixes and behind-the-scenes updates across the desktop app and coach.

  Consolidate Dependabot npm security patches and routine dependency updates, including `i18next` v26 and transitive runtime security fixes.

- d38521f: The coach drops the code that only the old Plan and Training pages and the old Chat planning flows used. That covers the legacy planning operations and lifecycle, the cycling draft builder, the planning request intake, the race outcome code and most of the race course code, the Training page's activity analysis, and the kernel repositories nothing reads any more. The RPC methods `getPlanState`, `executePlanTransition`, `createPlanningRequest`, `createWorkoutPlanningRequest`, `getPlanningRequest`, `retryPlanningRequest`, `resumePlanningRequests`, `getActivityAnalysis` and `plan.history` are gone, with the `coach.planProgress` notification and the PL-T and PL-S ids. `listPlanningRequests` stays as Chat's Plan creation read. Every table and migration stays.

## 0.2.0

### Minor Changes

- 71a5e7d: User-facing: When you first open a ride in Activity review, the coach writes a short verdict on it with one reply on your own model; if that fails, the ride says so and spends nothing more until you press Write again. You can leave the coach a note on the ride that it reads when you write again, and Ask the coach, here and on a Calendar workout, now adds its question after whatever you have already typed in Chat.

  The `plan.calendar` RPC gains `read-review`, `write-verdict` (with an `expected` state and reply count, refusing with `review-changed` when they moved on) and `save-note`; `decide-ride` also starts the verdict when the athlete answers the match, and a verdict that cannot start never fails the saved match. The verdict moves only through the engine's `coachTextStep`, which now records whether a failure came from the model or from an interrupted write and writes again on open only after an interrupted one. It runs in the background on the athlete's chat model under the new `coach-text` caller, asks for low reasoning effort with a 600-token cap only where the provider honours it (OpenAI reasoning models, codex-agent; Anthropic keeps thinking off at 600) and otherwise keeps the provider's default effort with a 2,000-token cap, aborts before its lease runs out, never abandons a write whose job is still running, and is stored with the note, the failure's cause and the last kept verdict in the new `activity_review` table (migration 037). The engine exports the writer from `@enduragent/engine/coach-text-writer`. `createWorkoutCardController` drops `composerEmpty` and prefills through `requestComposerPrefill`, like Activity review's Ask.

- df8343a: User-facing: A new Activity review page, below Calendar, lists your rides by Training Week and shows each ride's facts. When the app asks "Is this the Plan Workout?", answer yes, no, or another day's workout, and the Calendar shows your answer.

  The `plan.calendar` RPC gains `rides`, which runs the match refresher over the active Plan's part of the range and lists cycling rides with a ride-centric Plan Workout match and the Plan's Training Weeks, and `decide-ride`, which confirms a suggestion, turns it down as Extra, or matches the ride to another nearby workout, and refuses with `match-changed` when the match differs from the `expected` one the page showed. The Plan Workout match repository now lets the athlete take back a confirmed heuristic match and confirm a pairing turned down earlier, and never stores a second confirmed match, or a new suggestion, for a workout or ride that already has a confirmed one; `observe` returns null when it stores nothing and leaves an unchanged suggestion as it was. Confirming a match deletes the other suggestions for that workout and that ride, and the new `withdraw` deletes a suggestion or an intervals.icu pairing the system derived, never the athlete's own answers, so both come back when the evidence returns. The match refresher stores no length for a zero-length ride, withdraws an intervals.icu pairing the ride no longer carries, and the Plan page projection prefers a confirmed match over a suggestion. Turning down or moving a ride's match records its current intervals.icu pairing as unpaired, so the pairing does not come back. Matching a ride again to a workout whose intervals.icu pairing the athlete turned down clears that unpaired row (`clearUnpaired`) and stores the athlete's own match.

- 09a5e23: User-facing: A new Plan now waits for your Approve before anything reaches intervals.icu. The Calendar shows this Training Week and next as one set to approve, and Settings can make each later week wait for its own Approve. You can also turn on starting Enduragent at login so later weeks go out on time.

  Activation writes "waiting for Approve" in the same transaction. While the first Approve waits, later weeks show the day they will go out. The renderer gains a Start at login bridge over two trusted IPC channels, reusing the tray's durable login-item path.

- 2efcf2b: User-facing: The Calendar has a Plan details panel with your Plan's dates, progress and history, and with Replace Plan and End Plan. Ending a Plan keeps today's workout and any workout you changed in intervals.icu, unless you choose to remove those too.

  The `plan.calendar` RPC gains `plan-details` (history from applied Plan Changes, plus what End would remove, keep for today, and leave as the athlete's own) and `save-end-choice`, which stores the athlete's ticks for the cleanup run before the existing `plan.close`.

- 7cba733: User-facing: Replacing your Plan no longer changes intervals.icu until you approve, so Not now leaves your old Plan there. The Approve sheet lists the old Plan's workouts that come off from tomorrow on, and the new Plan's first two Training Weeks go on only after those are gone.

  Replace activation records a cleanup hold (migration 036, `plan_cleanup_hold`) instead of a cleanup job. The new Plan's first `approve-weeks` releases it in the same transaction through the engine's `athlete-approves-replacement` step, and can carry the athlete's ticked changes as the old Plan's close choice. Ending or completing the waiting Plan releases its holds, and the drain releases any hold whose replacement no longer waits. The `plan.calendar` read gains `replacing`.

- 3436f66: User-facing: Your Plan now keeps this Training Week and next on intervals.icu, sending each new week 7 days before it starts. Changes you make to a Plan workout in intervals.icu are kept instead of being put back by the app.

  The desktop calendar mirror sends whole Training Weeks and keeps intervals.icu's own read-back of each workout as its baseline. It writes only after re-reading the event and finding it unchanged, and never sends a write that changes nothing. End and Replace remove the old Plan's own workouts from tomorrow on, and leave today's workout and the ones the athlete changed. A new `plan.calendar` call approves weeks and saves the "Approve each week" setting.

- 8fb56b4: User-facing: After a Plan ends, Activity review keeps its rides, and the rides you confirmed, under headings that name the Plan and the day it ended, and you can still answer them for 14 days. On an event day the day's longest ride is offered as the event, and the Calendar asks "Is this it?" without opening Activity review first.

  Each `PlanCalendarRide` now carries its own `plan` (`planId`, `name`, `status` of `active`, `closed` or `closed-read-only`, `lastDateKey` and `trainingWeek`), and the `rides` result drops its single `plan` and `PlanCalendarRideWeekSchema`. The coach resolves a ride's Plan in this order: the Plan that confirmed it, else the active Plan when its span holds the day, else the newest closed Plan that holds it, else the active Plan as before. A completed Plan's span ends on its last day; a stopped Plan's ends on the day it was stopped, and it offers no workout after that day unless a ride already confirmed it. The `rides`, `ride-plan-detail` and verdict reads and `decide-ride` all use that Plan, suggestions refresh only on the days each Plan owns, and a closed Plan turns read-only 15 days after its last day: no suggestion, no other-day list, and `decide-ride` refuses with `no-active-plan`. The Calendar `read` now first refreshes the active Plan's suggestions, still store-only, over the part of its range inside Activity review's window (119 days ago through today), in its own transaction; a failed refresh is rolled back and logged as `plan_calendar_suggestions_not_refreshed`, and the read goes on. The kernel's match guard spans Plans: no Plan suggests or confirms a ride another Plan confirmed, and a confirmation clears every Plan's other suggestions for that ride. Each refresh starts by deleting the Plan's suggestions for rides a different Plan confirmed (`dropHeldSuggestions`), and withdraws any Plan's intervals.icu pairing that intervals.icu moved or dropped for the rides it covers (`readPairings`). Migration 042 indexes `plan_workout_match(activity_id)` for those reads and the guard. `refreshPlanWorkoutMatches` suggests a `kind: "event"` Plan Workout for the longest same-day cycling ride whatever its length, before any other workout that day, withdrawing any other open suggestion for that ride; any other pick skips a ride that already carries another workout's suggestion, so a ride carries at most one. Activity review adds the English `activity.review.list.earlierPlanWeek` key, and groups rides by Plan week in first-seen order, so a ride the old Plan holds on the new Plan's first day joins its Plan's group.

- 001b496: User-facing: You can leave a short note for the coach on any workout in your Calendar, and the coach reads it in Chat and when it changes your Plan. The note stays on this computer and never goes to intervals.icu.

  Migration 039 adds `plan_workout_note` (one note of up to 500 characters per Plan Workout, deleted with its workout). `plan.calendar` gains `save-workout-note` and each Calendar workout gains `note` and `noteEditable`; saving starts no sync, no coach reply and no model call. End Plan and a released Replace delete the notes on the workouts they take off. The planning read gives the current week's workouts an `athleteNote` and lists later notes in `upcomingNotes` (20 nearest, with `upcomingNotesLeftOut`), and the Plan Change check receives the notes from today as `athleteNotes`.

- 2a0d62e: User-facing: An FTP you choose while building a Plan in Chat is set in intervals.icu when you approve your first two weeks, and no workout is sent before it is. If intervals.icu does not answer, nothing is sent and you can retry, send with targets by feel, or wait.

  FtpFacts now come from the store: the connection, the one FTP, whether a Ride settings record landed, and the latest wellness eFTP, rounded once. The first Approve rereads intervals.icu, writes the chosen FTP with the full Ride record when none is there, uses intervals.icu's FTP when one appeared (the same number included, with no write and no ftp_accepted row), uses the store's synced FTP when the reread fails, and returns ftp-not-set otherwise, leaving the delivery waiting. Before the write, plan_start_ftp records that this Plan is setting the FTP, and nothing is written if that record fails. A later reread that finds the chosen number counts it as set by this Plan, also at Retry or after a crash, and never for another Plan. The ftp_accepted row and the Plan's written outcome are recorded in one transaction right after the write, so both stay when the Approve is then refused or the Plan ends. Migration 040 widens ftp_accepted with plan-estimate and plan-typed bases and adds plan_start_ftp for the first Approve's attempt and outcome. A settings sync runs before the first weeks are sent only when intervals.icu's FTP is not in the store yet; after a write they go out at once. The Approve sheet gains a Your FTP block that stays through a Replace's removal, setting-ftp and ftp-failed states, and "Send with targets by feel" unless intervals.icu already has an FTP; the Calendar gains a first-Plan banner after Not now and the chosen FTP on workout cards until Approve.

- 60bd772: User-facing: When intervals.icu has no FTP, Chat now asks one last question before it builds your Plan: use intervals.icu's estimate, type your FTP, plan a 20-minute FTP test first, or build by feel for now.

  Plan creation gains an `ftp` answer key, an `ftp-question`, and steps up to 10 of 10. Whether the question is asked comes from one live input, FtpFacts: it is asked when intervals.icu is not connected or has no Ride FTP, and never after "No training for now". When intervals.icu has an FTP, the question offers that FTP and the test, and an earlier eFTP, typed or by-feel answer counts as intervals.icu's FTP without making the Draft stale. Workout content gains a `max` target, allowed only in the FTP test's main step, the `ftp-test` zone and kind, and the `set-ftp` reason. With a "test first" answer the Draft builder, now version 4, puts a 60-minute FTP test in the first slot that allows hard training, has 60 minutes under every limit, and comes before the last 7 days ahead of an Event. A Plan Change never shortens the test and counts it as hard training: when a Change takes 60 minutes of hard training from its day, the test moves to the first later day that fits, under the creation answers and every Change still applied, or is removed when none does. The test takes the place of the nearest hard session in its week, which becomes an Endurance ride, or is dropped when the week would otherwise go over its weekly hours. In a fixed Plan where no workout can trade days with the test, it replaces the target day's workout. A Change can now remove a ride the athlete didn't name, when the FTP test takes its place. When only the last 7 days before an Event could hold the test, the question's note and the Plan Change line say so. When no week has room within its weekly hours, or the only days left are in weeks that have already had their hard session, the Plan Change line says that. A no-hard restriction that ends the day before the Event counts as covering the whole Plan. A workout with an all-out step sends no steps to intervals.icu. The FTP itself is written by the first Approve (see ftp-at-approve).

- 1949824: User-facing: Enduragent now uses one FTP, the one in intervals.icu, shows each ride's FTP and FTP history on Activity review, and writes a coach's proposed FTP to intervals.icu only after you confirm. Chat's Change one thing no longer offers Correct FTP, past FTP changes stay in Plan history, and Plan details no longer shows old FTP guidance.
- a94f8f2: `ride-plan-detail` now lines a ride up only with the laps from its original file, never with the laps in intervals.icu's generated FIT, which are intervals.icu's detected intervals rather than the athlete's lap presses. For a ride confirmed to a Plan workout with steps, the first read answers `reading` and downloads `GET /api/v1/activity/{id}/file` once in the background, with a 120 s budget for that one request. The download stops once the body passes 128 MiB, and an answer that isn't a 2xx is closed without reading its body. The file is read off the coach's thread, in a worker with a 256 MiB heap and 10 s to answer, and scanned in one pass for its laps only (FIT, TCX, gzipped or not). Only each lap's start, elapsed and timer seconds come back, and only they are kept, in the new `ride_file_read` and `ride_file_lap` tables (migration 041). The file is never stored.

  A file with one lap answers `one-lap`. These answer `no-laps`: a file with no laps, a GPX, a FIT or TCX that can't be read, and a file whose laps can't be stored. So do a file over 128 MiB, a file with more than 2,000 laps or nested more than 32 deep, a file whose lap starts go backwards, a UTF-16 file, a zip, a gzip that inflates with bytes after it, won't inflate or inflates past 128 MiB, a gzip of a gzip, an XML file whose DOCTYPE has an internal subset, and a file that runs the worker out of memory or past 10 s, which is logged as `ride_file_parse_out_of_memory` or `ride_file_parse_timed_out`. A FIT file counts as unreadable only when the FIT reader rejects the file itself, as with a bad CRC or header; when the reader throws instead, the read fails and is tried again. A ride intervals.icu has no original file for answers `no-file`, kept apart from a file with no laps in `ride_file_read.outcome`. None of these is asked for again.

  A failed download, an answer that isn't a ride file (an HTML page, an empty body, a JSON error, other XML or a gzip cut short), and any other error while reading the file answer `failed`. A lap start corrupted inside the file is read as it stands as long as the lap starts stay in order, so a lap's window can overlap the next lap's; this is accepted, since a download over HTTPS can't corrupt bytes. The request's new `open` field decides what happens next. A read with `open: false` answers `failed` and never downloads. A read with `open: true` downloads again and answers `reading`, unless the read failed less than 10 s ago. Every read answers `reading` while a download runs. The steps detail gains `lapsReadAtMs`. A ride whose laps came from the athlete's own imported FIT file keeps those stored laps, even when intervals.icu also has the ride. A ride with no intervals.icu record still uses its stored laps without the generated-FIT check. That path is unchanged and can't be reached yet. Nothing the athlete sees changes yet.

  For 4c-2: send `open: true` when Activity review opens a ride, and `open: false` while you poll a read that answers `reading`. Any poll interval works, because a poll never retries a failed read. For 4c-3: `lapsReadAtMs` is also set for a `no-laps` or `no-file` read, so "Written before this ride's laps arrived" must also check that the ride has laps.

### Patch Changes

- 5de1cb7: User-facing: When the old Plan's workouts cannot be removed from your intervals.icu calendar, the new Plan's workouts now wait even if you replace the Plan again, and the active Plan shows "Calendar sync failed. Retry available." (or "Connect to mirror Workouts" while intervals.icu is not connected) instead of "Up to date".
  User-facing: Retry calendar now stays available after repeated failures and removes the old Plan's workouts at once.

  The calendar drain and the Plan library read one barrier from `readCleanupBarrier`: the active Plan's mirror waits while any cleanup of another Plan is not verified, not only the newest one, and the active card shows that cleanup. A failed cleanup always offers Retry. Retry sends `retryCalendar` on the next `plan.list`, which reopens failed cleanups. Automatic cleanup retries keep the 15-minute wait after five failures, and mirror jobs keep their five-failure budget.

## 0.1.4

### Patch Changes

- 2fd6f2e: User-facing: Setup and Settings no longer ask for your injury status, so you can start coaching as soon as your AI and training data are connected.

  The `injury-status` Setup row, its intake draft and persistence in the onboarding controller, the `saveIntake` RPC, the `intake` field of `getSetupStatus`, the kernel intake repository, and the `setup.intake.*` and intake error catalog keys are removed. Setup now has two required items. `PROTOCOL_VERSION` moves from 36 to 37. The `intake_flags` table and any row an earlier version saved stay in the store untouched; nothing reads or writes them anymore, and no migration runs.

## 0.1.3

### Patch Changes

- d4be2cf: User-facing: A wellness day that leaves out weight, resting heart rate, heart-rate variability, or sleep is no longer skipped.

  `WellnessDaySchema` required `weight`, `restingHR`, `hrv`, `sleepSecs` and `sleepQuality` to be present, so a day that omitted one failed to parse and was dropped. The five keys now default to `null`. First of six changes for #1130.

- 1e3c8f9: User-facing: Wellness days sync again, so the coach can see your resting heart rate, heart-rate variability, and sleep.
  User-facing: A fatigue score you log yourself is kept apart from your training-load fatigue in synced days.

  Every path that turns a platform wellness day into a `WellnessDay` now goes through `decodeWellnessRow`: capture, the paged pull, the stored projection, the legacy sync, capture replay, and the two fixture tools. The raw fetch tool `tools/fetch-real-athlete.ts` still writes days as the platform sends them. `landWellnessRow` in the sync package turns one wire day into its archive identity and its typed store row. The store column `fatigue` holds only the self-reported score, and the field archive keeps the load averages under `load`. `renameTpFieldsOnWellnessRow`, `parseRenamedWellnessRow` and the injected wellness decoder are removed. A day with a value that cannot be stored is rejected whole. The paged pull names the key of a value it cannot store, and the fixture tool names the key of a day it cannot decode. Capture still skips that day without a count until the next change adds the per-lane report. Third of six changes for #1130.

- aae19b5: User-facing: The coach now tells a fatigue score you log apart from your training-load fatigue when it looks up wellness straight from intervals.icu.
  User-facing: The coach's wellness lookup now includes fitness and weekly fitness change for synced days.
  User-facing: The coach now says when some wellness days could not be read.

  `decodeWellnessRow` moves the score intervals.icu sends under `fatigue` to `subjectiveFatigue`, renames the load averages, and parses the day. It rejects a row that already carries a coach-only key, a row that still holds a platform load key after the renames, a score that is not a whole number, and a load average that is not a number. The live reader decodes each row, so `intervals_fetch_wellness` and the athlete snapshot read coach words in live mode. A row that cannot be decoded is skipped with a `notice` that names the first unreadable wellness field of each skipped day. A day skipped for a platform load key or for not being an object is counted but not named; when none can be decoded the read fails with `wellness_unreadable`. Stored days are unchanged, but the tool's key list now passes `fitness` and `weeklyFitnessChange` for them. Capture, projection and the legacy sync still use the rename and parse pair. Second of six changes for #1130.

## 0.1.2

### Patch Changes

- b30d963: User-facing: Long conversations recover from slow replies more reliably, and the app no longer pauses to tidy its log on every line it writes.

## 0.1.1

### Patch Changes

- 39902fa: User-facing: A reviewed Draft can now become your active Plan. Activating closes any Plan that was running and keeps your answers with the new Plan.
- 09c5ca3: Refresh runtime dependencies, including XML parser security fixes and desktop updater compatibility updates.

  User-facing: This update improves the safety of imported files and refreshes the libraries used for coaching and app updates.

- b2ddccb: User-facing: Plan creation in Chat can now build a Draft from your answers, with every week and Workout laid out under your confirmed limits. The Draft keeps the answers it was built from when you edit them.
- b38ae00: User-facing: Coach answers can now offer a safe Continue in Plan card, resolve Workout date conflicts, retry failed handoffs without duplicates, and recover a Proposal when a local Plan save fails.

  Chat keeps typed Plan handoffs with their transcript turn, while Plan protects athlete-created Workouts and requires review before applying a new date or replacing a coach-owned Workout.

- 66579e6: User-facing: Chat safely resumes unfinished Plan handoffs after relaunch. Deleting Chat attachment data keeps delivered Plan work and its compact origin record intact.
- 8c20aef: User-facing: Workout handoffs from Chat now open the same reviewable Plan Proposal after retries or relaunch, while Draft and Plan-creation requests continue in their exact Plan conversation.

  Planning stores the destination artifact and request relation together, preserves date conflicts for review, and keeps delivery retryable when destination intake is temporarily unavailable.

- d6d960f: Chat can securely rebuild a selected Workout handoff and restore its current Plan status after relaunch.

  The daemon resolves local Workout details instead of trusting renderer-provided snapshots, and durable handoffs can be listed by their source conversation.

- dc24ae3: User-facing: Applying or rejecting a Chat-originated Plan Proposal now records the matching Chat result atomically, so relaunch cannot show a stale or contradictory handoff.

  Planning keeps revised Proposals attached to their originating request, rolls back the complete Plan change when terminal-result storage fails, and leaves calendar mirroring separate from local success.

- 2d09c46: User-facing: Past chats can now be permanently deleted with clear confirmation while imported activities and Plan work stay intact. Chat also keeps its safety note visible when cards stack up, orders those cards consistently, and closes the compact Training context drawer reliably from the keyboard.
- 68bf244: Read selected activity files during processing and traverse XML without recursion.

  User-facing: Importing a batch of activity files uses less memory. Deeply nested GPX and TCX files no longer interrupt the import with a stack error.

- 30ca87f: User-facing: Backups made before the Planning storage update now restore successfully when they contain a replaced Plan. Current backups continue to restore the replacement history safely.
- 9ed12a5: User-facing: The Plan page can now read your unfinished Plan creation, your active Plan, and your closed Plans together.
- 9a9665f: Add a confirmation before discarding unfinished Plan Creation work in Chat.

  User-facing: Discard an unfinished Plan you started in chat without affecting your current Plan or your chat history.

- c507634: End an active Plan locally before removing tomorrow-onward Plan-owned Intervals workouts, with durable retry and verify-only recovery that preserves today and athlete-created events.
- e649a25: Add display-only Estimated CP from two eligible recent measured-power efforts, including stale and unavailable states, an explanatory tooltip, evidence and route-assumption drawers, and strict isolation from FTP and Plan mutations.
- b02a1e8: User-facing: Plans now end automatically after their final date and let athletes record the race as Completed or Not completed without changing their saved Plan.
- b87174d: Replace an active Plan atomically while preserving today, verify tomorrow-onward cleanup of the old Plan before writing the replacement’s next seven days, and keep failures recoverable after relaunch.
- a52086c: Add Plan-scoped settings with immediate persistence and safely auto-apply eligible future workout duration reductions.
- 6546ba5: User-facing: Active Plans can now show one automatic, score-free review of the latest completed week after a successful sync.
- 2567965: User-facing: Plan coach conversations now collect durable training inputs, show a reviewable summary, and create a complete structured Draft before anything can activate or reach the Intervals calendar.

  The Plan composer stays at the bottom, optional Race Course attachment lives inside it, and interrupted intake saves recover from the conversation after relaunch.

- a415177: Add the internal training-history contract, persisted coverage evidence, calendar-aware capture plan, and state composition wiring.
- 4018b25: Keep Training History freshness and calendar windows anchored to the current successful sync and the athlete's active timezone.

  User-facing: Training History now stays current after a successful sync that finds no new data, and its week boundaries follow your active timezone without requiring a restart.

- f65201d: User-facing: Training History now marks only the dates affected by dropped activities as incomplete. Open weeks and comparison callouts no longer claim totals for days that have not finished.

## 0.1.0

### Minor Changes

- 10c6d16: Add read-only local bundle projection for the Reference layer.

### Patch Changes

- 8ac6eec: Record one store-level owner fingerprint from the resolved intervals.icu athlete identifier at sync time, compare it read-only before credential saves, allow saves when the comparison is unavailable, and keep credential rotation independent from account ownership.
- a6f259c: Add resumable incremental activity-history preparation and materialization while retaining the full Reference layer rebuild as an invariant oracle. Internal operator infrastructure; ships nothing to athletes.
- ec24061: User-facing: Prevent ambiguous duplicate activity streams from producing misleading training analysis.
- 5428c22: Keep Reference layer projections cycling-only while retaining athlete-wide wellness and cycling FTP history. Internal infrastructure; ships nothing to athletes.
- 0ab935f: Add a trusted canonical-activity resolver and revision key for bounded ride analysis.
- 42c6efa: Decode FIT artifacts into deterministic local-store rows with content-derived
  keys, identity-preserving developer fields, aligned stream blobs,
  archive-first persistence, and byte-identical re-ingest verification.
- 517a34f: Add the Reference layer intervals.icu source with archive-first activity, stream,
  wellness, sport-setting, and FIT hydration plus deterministic activity revisions.
  Private infrastructure; ships nothing to athletes.
- c122f29: Invalidate cached session and date metrics for both replaced and incoming
  activity scopes.
- 111261c: Add deterministic dedup planning, authored confirmations, and stable import reporting.
- 4e996bc: Add the content-addressed raw-archive manager to the pure kernel and its Node
  host adapter: content-addressed artifact writes, gzipped canonical-JSON payload
  snapshots, quarantine routing for unparseable inputs, and a structurally
  never-delete, archive-first write surface behind the injected Crypto and
  FileSystem ports.
- 66fc866: Add the node:sqlite Storage-port driver, the pure repository-port layer
  (anchor-history insert-if-absent / read-current, raw_file and source_record
  upserts), and the INV-2 canonical ordered-logical-dump harness with an
  engine-stable float serializer.
- b8a8ef0: Add the local-first athlete store's schema v1 as a single numbered migration
  (Domains A–H) shipped bundled-as-string behind an ordered migration list on a
  new store/migrations subpath, with a migration-executes-and-is-FK-consistent
  test gate. Private-package infrastructure; ships nothing to users.
- 0b73876: Add strict TCX/GPX fallback parsing, deterministic quarantine reasons, and
  quality-ranked whole-concern arbitration that preserves higher-quality data.
- 00ee9f4: Persist per-source synchronization failures and keep mixed API and FIT activity presentations deterministic.
- 68821e7: Add immutable Reference capture sidecars with replayable endpoint evidence and exact live-fetch ordering. Private infrastructure; ships nothing to athletes.
- 9a7961c: Relocate portable Reference layer and concurrency sources into the kernel,
  preserving core consumers through compatibility shims and explicit subpaths.
- ded6067: Add opt-in repair-fixer settings with deterministic derived-state rebuilds. Internal infrastructure; ships nothing to athletes.
- 336462d: Add atomic request reservations for bounded analytics refreshes.
- fd9cd3a: Add the sync-source contract, deterministic source revision state, and opt-in Retry-After lower-bound handling while preserving existing capped retries. Internal infrastructure; ships nothing to athletes.
