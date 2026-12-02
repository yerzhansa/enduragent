---
"@enduragent/desktop": patch
"@enduragent/kernel": patch
"@enduragent/coach": patch
---

User-facing: Plan Changes no longer say they are paused right after a sync just because you have not ridden for a day or more, and a workout you skipped now shows Missed after the next sync instead of staying "Not synced yet" until your next ride.

The last successful intervals.icu sync is now read from the reference capture's coverage commit (`training_history_coverage_commit`, `authority_kind = 'reference-capture'`, stamped with the capture's start time), not from the newest activity snapshot's `archive_epoch_s`, which is the ride's start time. Both the Plan Change pause (ADR-0051, 24 hours since the last successful sync) and the calendar's Missed / "Not synced yet" (ADR-0050, a sync that started after the day ended) read it. Activity review's "Last checked" reads the same value.
