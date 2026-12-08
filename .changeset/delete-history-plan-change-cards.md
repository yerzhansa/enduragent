---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/coach": patch
"@enduragent/coach-contract": patch
"@enduragent/kernel": patch
---

User-facing: Delete history now also removes Plan Change cards and their Undo from Coach, and they stay gone after a restart. Your Plan on the Calendar does not change.

Fixes chat QA finding 27 (2026-12-08):

- `plan.list` reports `conversationErasedChangeIds`: the active Plan's Changes that were settled (applied, cancelled, superseded or stale) before the conversation erasure cut-off on disk. `readErasedBeforeMs` takes the latest cut-off across every `coach_timeline_erasure` row; Delete everything covers up to the moment it ran.
- Coach drops those Changes' cards and receipts. A Change still pending at the erase stays, even once it is applied later. The Plan keeps every Change, so supporting events, Undo context and the Calendar are unchanged.
- After a delete, the renderer clears the stale Plan Change notice, error and focus request, and rereads the Plan library alongside `historyErased()`.
