---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Page headers in narrow desktop windows now stay on a single row so buttons like Show in calendar stay fully visible instead of stacking or getting cut off.

Desktop pages now share a single-row 52 px header where the title and action buttons never wrap, and the subtitle truncates on one line and visually hides below 7rem (112 px) while keeping its full text in the page region's accessible description.
