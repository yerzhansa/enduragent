---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/i18n": patch
---

User-facing: When a sync with intervals.icu fails, Activity review now says when it stopped answering, keeps your earlier rides and reviews on screen, and offers Retry. If your intervals.icu sign-in has expired, it also links to Settings so you can sign in again.

The window's sync coordinator keeps the time of the last failed sync (an operation, partial or not-in-use failure) until a sync succeeds; an interrupted connection or a protocol fault leaves it as it was, and a quiet background sync never sets it. The sync view carries it as `failedAtMs`, and Activity review shows the panel above the ride list and the ride while it is set.
