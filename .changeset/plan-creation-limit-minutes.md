---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Plan creation now shows a ride-time limit under an hour in minutes, like 45 min, instead of 0 h 45. A longest ride under an hour from your intervals.icu history reads the same way.

Plan creation's `hours()` text helper returns the shared `chat.card.duration.minutes` message below 60 minutes. Limit chips, the Draft's Limits answer and the usual week's history lines all use it; no catalog changes.
