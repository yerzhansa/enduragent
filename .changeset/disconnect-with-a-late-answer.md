---
"@enduragent/desktop": patch
---

After a Disconnect of intervals.icu that ended with an error, ask the coach once, for at most 10 seconds, if it still has a key. When it has none, the Disconnect worked: the access is revoked and the saved key is deleted. Until now the app sent the saved key again.

User-facing: Disconnecting intervals.icu no longer connects it again by itself when the coach removed the connection but answered too late.
