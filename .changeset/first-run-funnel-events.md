---
"@enduragent/desktop": patch
---

Count two more anonymous first-run steps: `setup_shown` when the Setup card is shown and `sign_in_started` when a browser sign-in starts, with the service only (`google`, `openrouter`, `chatgpt` or `intervals`).

User-facing: Enduragent's anonymous usage data now also says when the Setup card was shown and when you started a sign-in, never with which account.
