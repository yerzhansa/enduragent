---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: The coach's verdict on Activity review now reads at normal text size instead of oversized type, so it fits in fewer lines and matches the rest of the page.

`CoachVerdict` draws the kept verdict and the earlier verdict with the prose token (`text-base`, 16/24 px) instead of `text-lg leading-relaxed` (20/32.5 px). The race verdict uses the same component.
