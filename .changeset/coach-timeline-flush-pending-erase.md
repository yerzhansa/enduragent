---
"@enduragent/desktop": patch
"@enduragent/coach": patch
"@enduragent/kernel": patch
---

User-facing: Deleting part of your chat history soon after updating no longer stops the coach from saving notes from your older chats, and no longer makes it save notes it already had.

Fixes TL-4 of `verify-desktop-coach-timeline` (ADR-0093 option A). `repository.erase` raises `flushed_through_seq` only to just below the first kept entry in (`flushed_through_seq`, `origin_seq`) that a flush reads, instead of always to `origin_seq - 1`. `readFlushWindow` now skips migrated history up to `readLegacyFlushedThroughSeq`, the newest migrated legacy boundary above the first live entry, instead of the newest boundary at or after `origin_seq`, which Delete history moves.
