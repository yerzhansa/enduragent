---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Coach chat no longer gets stuck on "Loading earlier messages…", and scrolling up loads older messages even while the coach checks for new ones.

Fixes AH-4 and AH-5 of `verify-desktop-chat-attachments-hydration`. The timeline hydrator's `load()` frees its single-flight task before it publishes, so the `ChatView` fill effect that runs inside the ready publish starts the next page, and `loadEarlier()` waits for the background `loadNewer()` poll instead of getting the poll's task back.
