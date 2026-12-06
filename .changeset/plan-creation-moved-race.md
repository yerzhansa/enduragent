---
"@enduragent/desktop": patch
"@enduragent/coach": patch
"@enduragent/kernel": patch
---

User-facing: If a race you picked moves in intervals.icu before you finish your Plan, the Draft now uses the new date and says it changed.

Fixes local issue 472. Reading the Plan creation card now matches each stored race to the synced race with the same intervals.icu id and takes its current name, date and priority, so the Draft rebuilds and `plan_creation.activate` returns `draft-changed` for a moved race. New creations store the intervals.icu id with each race; races without one, and races intervals.icu no longer lists, keep their stored values.
