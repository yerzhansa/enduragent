---
"@enduragent/desktop": patch
"@enduragent/coach": patch
"@enduragent/engine": patch
"@enduragent/kernel": patch
---

User-facing: The coach keeps up with long conversations without slowing your replies. Older parts of the chat are summarized in the background while you are away, so a long conversation never makes you wait, and the coach can still recall what you said weeks ago. Each reply also sees your last 14 days of training.

ADR-0093 slice 4. A per-daemon background job compacts the desktop conversation into dated episodes (`coach_context_episode`), keeps the 6 newest turns word for word, flushes memory first and stores the flush watermark in SQLite. A new athlete message aborts the job, which runs again after the reply. After three failed summaries it writes a digest with no model call, and it makes at most 12 model calls a day. Telegram and the terminal app keep their turn-time trim.
