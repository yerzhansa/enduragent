---
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
"@enduragent/engine": minor
"@enduragent/i18n": minor
"@enduragent/kernel": minor
---

User-facing: When your old Plan's workouts can't come off intervals.icu, the Calendar says so in a banner with how many are still there, the time and the reason, and nothing from your new Plan is sent until they are gone. This now also covers a Plan you ended, and Retry or Open intervals.icu lets you clear them.

The banner takes the place of the old Plan library's Retry calendar. It shows after the first failed background try (`CLEANUP_BANNER_AFTER_FAILURES`), or after Not now in the Approve sheet's Removing failed state, and stays until the old Plan's cleanup is done. While the app is open, the calendar drain tries a failed cleanup again 15 minutes after each failed background try, five tries in all; a Retry or Approve is one extra try that doesn't use one of them up, and moves the next one to 15 minutes after it only when that try was already due. The same timer tries a failed send of the active Plan's weeks again 15 minutes after each failure while it is under its five-failure budget, whether a Change or a week that fell due by itself sent it, and never waits less than a second. The budget only stops the timer: a sync, an Approve or another change from the athlete still tries the send. A workout already gone from intervals.icu when the cleanup deletes it counts as removed. A Plan library read no longer kicks the drain. The open Calendar re-reads every 15 seconds while the banner shows, so a background try that fails moves its time on and one that works removes it. Retry calls `plan.calendar` `send-again`, follows the cleanup with the Approve sheet's status lines, and sends the new Plan's due weeks. The Calendar read gains `oldPlanCleanup`, with whether the old Plan was replaced or ended, also when no Plan is active. A failed cleanup records how many workouts it could not remove, whether intervals.icu refused the change or did not answer (none when the error was the app's own), and when its last background try failed, in three new `plan_reconciliation_job` columns (migration 043). English only so far.
