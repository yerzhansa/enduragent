---
"@enduragent/coach-contract": patch
"@enduragent/core": patch
"@enduragent/engine": patch
"@enduragent/coach": patch
"@enduragent/i18n": patch
---

Adds the coach-process side of Free Coach, the optional AI lane with free starter credits for Google sign-in, still with nothing wired into the screen. The coach process keeps one Free Coach state and its record, reads the balance from OpenRouter, sends the low and used-up credit events, and tells a credit failure, a refused key and a model failure apart on a Free Coach turn. Free Coach turns count toward the daily spend limit, a changed Free Coach model is applied after the failed turn, and the Telegram bot gets its own answers. The Free Coach key comes only from the encrypted credential store, never from the environment.
