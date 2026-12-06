---
"@enduragent/desktop": patch
"@enduragent/coach": patch
"@enduragent/engine": patch
---

User-facing: If deleting chat history fails partway, the app now finishes it before any new coach card appears, and a ride debrief or sync problem card held back during that time shows up afterwards instead of never. After a crash during background memory upkeep, the coach no longer saves the same notes twice.

Fixes TL-1, TL-2 and TL-3 of `verify-desktop-coach-timeline` and G1, G2 and G5 of the ADR-0093 verification (2026-12-06):

- TL-1: `lockPausingWriters` checks `unfinishedErasure` inside the session lock. While an erase is unfinished it keeps card writes and compaction paused and retries `runImport` with backoff (5 s doubling to 5 min); the next lock that finds nothing unfinished releases every kept pause. `stop()` refuses held writes.
- TL-2: `cutBeforeSplitPairs` also moves an older-than cut-off back to the card of every `card-resolved` receipt it keeps.
- TL-3: `memory_write` and `ledger_append` await a `beforeWrite` that advances the flush watermark to the cut before they write (at-most-once instead of at-least-once for that window).
- G1: a ride verdict kept while its card was refused is posted when proactive cards start and on the next sync.
- G2: card reads (`has`, `openCard`) wait behind the erase hold, so a sync failure mid-erase posts its card after the erase.
- G5: Delete everything while the move has failed finishes the move afterwards, so cards start.
