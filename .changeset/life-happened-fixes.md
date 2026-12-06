---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/coach": patch
---

User-facing: Life happened on today's workout is steadier. An action no longer closes or puts its error on a popover you opened while it ran. A tap no longer drops, brings back or replaces a change you are discussing in Main Chat, and Keep it easy no longer comes back after Undo. Once today's ride syncs, Life happened is over for today: no options, result line or Undo. In a Flexible Plan, choosing another workout for today ends Life happened for the earlier tap, so Undo can no longer put a second workout on today.

Fixes LH-1 to LH-8 from the `verify-calendar-life-happened` skill. The renderer's `run()` ends on the popover it started from and I feel better waits while a Today action runs. A tap reads and proposes Main Chat's change again inside its own transaction, and refuses with `plan-change-refused` when it would need the intervals.icu confirm while Main Chat's change is pending. `reproposable()` leaves out Keep it easy and I feel better. A ride for today ends Life happened for today, with or without a tap, and refuses an approved tap confirm; another Plan workout on today after a tap ends it too.
