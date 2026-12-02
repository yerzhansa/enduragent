---
"@enduragent/coach": patch
"@enduragent/engine": patch
"@enduragent/desktop": patch
---

User-facing: When you keep your own steps for a workout you changed in intervals.icu, its card on the Calendar no longer lists the Plan's old steps. If your new steps keep the same total time, the Plan still keeps its steps, so "Put the Plan's version back" sends them to intervals.icu again.

Keep your version now remembers, on the copy's baseline, what intervals.icu held right after the app's last write (`planReadBack`). Every app write to an athlete-owned copy stamps it, and a Keep on a Plan-owned copy takes it from that copy's read-back; a copy kept before this release has none and shows the steps as before. The Calendar card leaves out the Plan's steps, FTP line, load, zone and "Why this workout" while the kept intervals.icu description differs from that read-back (both read back from intervals.icu, so its own formatting never counts as an edit). The Plan Workout itself is unchanged: a steps-only Keep still records no Plan Change, a rename or move kept on its own keeps the steps on the card, and the next write of the Plan's version (Put back, or an approved coach change flagged to replace the kept edit) shows them again. A steps edit that also changes the workout's length is kept as a length change, as before, and drops the Plan's steps.
