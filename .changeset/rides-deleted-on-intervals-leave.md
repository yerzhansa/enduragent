---
"@enduragent/kernel": patch
"@enduragent/kernel-node": patch
"@enduragent/sync-intervals-icu": patch
"@enduragent/coach": patch
"@enduragent/desktop": patch
---

User-facing: A ride you delete on intervals.icu now leaves the app at the next sync, with its verdict and note, and a ride you typed in by hand, deleted and typed in again shows once. Rides older than the last 84 days stay, and a sync that could not read the whole list from intervals.icu removes nothing.

Each sync's reference capture lists intervals.icu activities for its 84-day window in one request. `inventoryActivityWindow` calls that list complete only when it is an array and every row carries an id. When it is complete, `capture.ts` calls `reconcileUpstreamWindow` before the import: stored intervals.icu records dated in the window (`session.local_date_key`) that the list no longer has get a row in the new `source_record_retirement` table (migration 045), and records listed again lose theirs. A reconcile that changes anything runs the global replan, which leaves retired records, and bulk FIT files whose every id is retired, out of the derived rows. It then settles the review rows by candidate: a session whose every candidate left loses its `activity_review`, `plan_workout_match`, `ride_file_read`, `ride_file_lap` and `ride_stream_check` rows, a session re-keyed because a duplicate or a brick leg left keeps its verdict, note and plan match under its new key (planned up front, through parking keys, so chains of brick legs move together), and rows that cannot move are never left on a key another ride now has. Every later rebuild honours the table, and an import that carries a retired id, or a file with a retired file's bytes, takes the full rebuild, so a retired ride stays out across restarts and renames. A failed or partial list, and rides older than the window, retire nothing. The global replan module is split into source rows, caches, orphan reports, cluster planning and materialize modules. The `verify-intervals-sync-model` skill gains a `RideRetirement` TLA+ model with two rules.
