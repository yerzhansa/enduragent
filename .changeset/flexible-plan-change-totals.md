---
"@enduragent/desktop": patch
"@enduragent/coach": patch
"@enduragent/sport-cycling": patch
---

User-facing: Plan change previews for a flexible plan now count workouts that have no day yet, so choosing today's workout no longer shows your plan totals jumping from 0 min.

Fixes PC-1 (`FlexibleChoicePreservesPlanTotals`). `planTotals()` sums every workout, dated or not. The `weekly-duration` trim budget keeps counting only dated workouts, through the shared `datedMinutes()` helper. The coach's kept-edit approval now uses `planTotals()` too, instead of its own copy of the old sum.
