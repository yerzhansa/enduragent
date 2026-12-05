---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/engine": patch
"@enduragent/coach": patch
"@enduragent/coach-contract": patch
"@enduragent/i18n": patch
---

User-facing: Your conversation with the coach now keeps going from day to day. It no longer starts over each morning, so the coach still has yesterday's talk. New chat and Settings › Reset conversation are gone, and the Chat page is now called Coach.

ADR-0093 slice 1. The engine skips the stale-reset branch for chat id `desktop`; Telegram and the terminal app still reset daily. The daemon no longer lets the renderer call `resetSession` or `hasSession`. The renderer loses New chat, its dialog, Settings › Danger, the desktop `/start`, the session probe and every reset state. The desktop stops sending `conversation_started`; the Telegram bot the app runs still sends it, so the in-app privacy list now names it under the bot. Past chats stays and still lists conversations archived before this release.
