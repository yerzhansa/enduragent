---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/engine": patch
"@enduragent/coach": patch
"@enduragent/coach-contract": patch
"@enduragent/kernel": patch
"@enduragent/i18n": patch
---

User-facing: The coach now tells you on the Coach page when you missed yesterday's workout, with buttons to move, drop or swap it. On the first day of a new Training Week, a week review shows last week's workouts, time, load and form with a short note and next week's main workouts. If intervals.icu stops syncing or stops accepting your sign-in, a card says so and offers Sync now or Sign in again, and it turns into a one-line note once syncing works again.

ADR-0093 slice 5b. After each sync the daemon posts the sync-problem card or its `synced-again` receipt, then the week review (written by the new week-review prompt, with a plain fallback) and the missed-workout card. Morning checks and missed-workout cards left unanswered collapse to one line once their day ends.
