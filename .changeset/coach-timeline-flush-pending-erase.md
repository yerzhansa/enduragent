---
"@enduragent/desktop": patch
"@enduragent/kernel": patch
---

User-facing: Deleting part of your chat history soon after updating no longer stops the coach from saving notes from the older chats it moved over.

Fixes TL-4 of `verify-desktop-coach-timeline`. `repository.erase` raises `flushed_through_seq` only to just below the first kept entry in (`flushed_through_seq`, `origin_seq`) that a flush reads, instead of always to `origin_seq - 1`. This departs from ADR-0093's "raised to at least `origin_seq − 1`" wording for Delete history when a moved flush-pending segment survives.
