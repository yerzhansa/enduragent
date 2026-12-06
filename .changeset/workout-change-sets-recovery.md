---
"cycling-coach": patch
"@enduragent/desktop": patch
"@enduragent/core": patch
"@enduragent/coach": patch
"@enduragent/i18n": patch
---

User-facing: When a workout change cannot be checked or is blocked, the coach now shows it once with a Cancel button, instead of repeating the error after every message and refusing new workout changes until a restart.
User-facing: If the coach fails while revising a workout proposal you already had, your earlier proposal stays as it was, and a new set of workouts no longer lists changes from an earlier set that was dropped.
User-facing: Sending /start in Telegram now clears old workout proposals and confirmation buttons, so tapping a button from the old conversation does nothing.
User-facing: In the terminal, answering the coach with "yes" or "no" no longer approves or cancels calendar changes. Type approve, retry or cancel instead.
User-facing: If a workout delete went through but its reply was lost, the coach now sees after a restart that the workout is gone and lets you carry on. A restart right after the last workout was saved no longer offers an empty retry.

Fixes WCS-1, WCS-2, WCS-3, WCS-4, WCS-5, WCS-6 and WCS-8 from `verify-workout-change-sets`, whose ten rules now all hold as permanent guards. Blocked and uncertain records get a delivery handle and a cancel-only `dismiss` control. Staged revisions keep the prior active proposal and `rollback()` restores it on abandon or restart. A fresh set retains receipts only from an active proposal. Recovery completes a `preflighting` record with nothing pending, records an absent delete as `observed-desired-state`, and preflight drift during a retry stays `retry-ready`. Telegram `/start` calls `WorkoutChangeSets.discard()` and the new `ConfirmationGate.clear()` after a successful reset. Terminal approval drops bare y/yes/n/no and clears a stale control.
