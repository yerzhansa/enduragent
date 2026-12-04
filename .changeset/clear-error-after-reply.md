---
"@enduragent/desktop": patch
---

User-facing: When the coach hits a problem but still sends you its reply, Chat no longer keeps a red error banner beside that reply.

The turn reducer's `complete` case now clears `activeTurn.error`, so the Chat notice reads no error once a reply with final text completes. A send that fails with no reply still ends through `fail` and keeps its red alert.
