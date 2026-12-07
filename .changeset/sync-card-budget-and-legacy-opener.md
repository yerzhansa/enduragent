---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/coach": patch
"@enduragent/engine": patch
---

User-facing: The sync problem card now offers Sync now once intervals.icu accepts your sign-in again, and Sign in again whenever intervals.icu rejects it. Older coach replies moved from past chats no longer start with "Started a fresh session", and Telegram chats no longer use up the desktop coach's daily memory upkeep.

Fixes F1 (b, c), F3 and X1 of the ADR-0093 verification (2026-12-06):

- F1: the daemon's `getRuntimeConfig` reports `credential_checked` once intervals.icu answered the credential in use since the daemon started (a 2xx, a 401, or a 403 its probe confirmed). `syncProblemNeedsSignIn` shows Sign in again for a live rejection unless the key is missing (the vault's `re-prompt` latch no longer hides it), and trusts a live "not rejected" only when the daemon checked the sign-in, or a sign-in applied on this connection. A failed sync with no answer (offline, refused, timeout) no longer counts. A card with no last good sync keeps Sign in again, because no title fits that case yet. F1 (a), the coach's own line, is unchanged.
- F3: usage ledger lines carry an optional `chatId`; the desktop maintenance budget counts only `chatId: "desktop"` lines.
- X1: migrated turns drop the legacy fresh-session opener (`coach.history.reset` plus a blank line, in any catalog language) when the page is read. Stored rows and search text are unchanged.
- The e2e fake daemon now reports `credential_rejected` while a test rejects the sign-in, as the real daemon does.
