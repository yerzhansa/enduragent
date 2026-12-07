---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Deleting older chat history no longer leaves a coach choice spinning with no Retry; the coach goes on with the choice you saved.

Fixes CD-5 of `verify-desktop-chat-coach-decisions`. `historyErased()` waits for any decision action to finish, re-reads the decision, and resumes a saved choice that is still pending, like app start and Retry do.
