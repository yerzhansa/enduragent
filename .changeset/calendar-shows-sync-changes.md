---
"@enduragent/coach-contract": patch
"@enduragent/coach": patch
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: After you press Sync on the Calendar, workouts you edited, moved or deleted in intervals.icu now show as changed right away, without leaving the Calendar and coming back.

A sync starts the calendar drain without waiting for it, so the Calendar's post-sync refresh read the store before the drain had recorded the intervals.icu changes, and nothing read it again. The `plan.calendar` read takes a new optional `afterSync: true`; with it, the read waits up to 10 seconds for a drain that is already running, and it never starts one. The renderer sends it only for the refresh after a sync, and only when the Calendar is already on screen, so opening the page, moving weeks and Try again never wait.
