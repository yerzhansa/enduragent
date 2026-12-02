---
"@enduragent/coach": patch
"@enduragent/engine": patch
"@enduragent/desktop": patch
---

User-facing: When you keep your own steps for a workout you changed in intervals.icu, its card on the Calendar no longer lists the Plan's old steps. The Plan still keeps its steps, so "Put the Plan's version back" sends them to intervals.icu again.

Keep your version now remembers, on the copy's baseline, what intervals.icu held right after the app's last write (`planReadBack`). The Calendar card leaves out the Plan's steps, FTP line, load, zone and "Why this workout" while the kept intervals.icu description differs from that read-back (both read back from intervals.icu, so its own formatting never counts as an edit). The Plan Workout itself is unchanged: a steps-only Keep still records no Plan Change, a rename or move kept on its own keeps the steps on the card, and the next write of the Plan's version (Put back, a drag, or an approved coach change) shows them again.
