---
"@enduragent/desktop": patch
"@enduragent/sport-cycling": patch
---

User-facing: In a new Plan's Draft, each week now lists its workouts in date order, so a race no longer appears above the rides earlier in its week.

`buildCreationDraft` pushed the pinned Event before the weekly templates and never sorted. Each week's workouts are now sorted by date just before the week is stored; workouts without a date (flexible Plans) keep their template order after the dated ones. Which workouts are generated, their dates and minutes are unchanged.
