---
"@enduragent/core": patch
"@enduragent/desktop": patch
"cycling-coach": patch
---

The reference sync's one `events.list` call now reaches `FUTURE_RACE_WINDOW_DAYS` (365) days ahead instead of 28. `planned_workouts` keeps `WORKOUT` rows to the next 28 days as before and `RACE_A`/`RACE_B`/`RACE_C` rows to the next 365, so the synced-race source behind Plan goal candidates and Supporting Event sources holds races a Plan can build toward. The sync makes no extra request; the events response can be larger. The Plan-goal changeset carries the athlete-facing note.
