---
"@enduragent/desktop": patch
"cycling-coach": patch
---

The chat reply watchdog now treats provider keep-alives (Anthropic pings, OpenRouter processing comments) and an open thinking block as signs of life, so a model that thinks silently or a queued free model is no longer aborted after 30 seconds. A reply cut off mid-text by a timeout, network or server error restarts by itself when nothing was saved.

User-facing: Replies no longer fail as a network error while a thinking model or a busy free model is still working.
User-facing: A reply cut off by a connection problem now starts again by itself instead of asking you to resend.
