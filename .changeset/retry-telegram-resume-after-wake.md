---
"@enduragent/desktop": patch
---

User-facing: If Telegram cannot restart right away when your computer wakes up, Enduragent now keeps trying until it works, so your coach answers Telegram messages again without another sleep or a restart.

When the resume of Telegram polling after a wake fails, the Telegram power lifecycle retries it after 1 second, doubling the wait up to one minute, until the coach accepts it. A new sleep or quitting the app ends the retries, and a resume that finds Telegram turned off counts as done. The polling hold is now one state (`released`, `held`, `retrying`) changed through one function.
