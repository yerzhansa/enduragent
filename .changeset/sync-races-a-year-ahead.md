---
"@enduragent/core": patch
"@enduragent/desktop": patch
"cycling-coach": patch
---

User-facing: The coach now sees the races on your intervals.icu calendar up to a year ahead, not only the next four weeks.

The reference sync's one `events.list` call now reaches `FUTURE_RACE_WINDOW_DAYS` (365) days ahead instead of 28. `planned_workouts` keeps `WORKOUT` rows to the next 28 days as before and `RACE_A`/`RACE_B`/`RACE_C` rows to the next 365, so Plan goal and Supporting Event candidates include races a Plan can build toward. The sync makes no extra request; the events response can be larger.
