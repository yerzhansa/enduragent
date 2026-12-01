---
"@enduragent/coach": patch
"@enduragent/engine": patch
"@enduragent/desktop": patch
---

User-facing: When you keep your own version of a workout whose steps you changed in intervals.icu, its card on the Calendar no longer lists the Plan's old steps.

Keep your version now records a Plan Change that drops the Plan's steps when the kept intervals.icu description differs from the one intervals.icu held after the app's last write (both read back, so intervals.icu's own formatting never counts as an edit; `icuFingerprintParts` now returns the description). Before, Keep took only the name, day and length, and skipped the Plan Change when only the steps changed, so the card said "On intervals.icu, with your edit" over the Plan's steps. A rename-only Keep still keeps the Plan's steps, and a second Keep still changes nothing.
