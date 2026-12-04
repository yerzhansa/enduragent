---
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": patch
"@enduragent/core": patch
"@enduragent/coach": patch
"@enduragent/i18n": patch
---

User-facing: Enduragent on your computer now sends anonymous usage data, like which pages you open, and tells you so once in setup or above Chat. It never sends your messages, Plan, rides or keys, and you can turn it off any time in Settings › Privacy.

Wires ADR-0091 usage events into the desktop app. Main owns the notice state, records `app_opened`, validates every renderer event against an allowlist and the catalog schemas, and passes the resolved endpoint to the coach process, which records `coach_reply_finished` per turn as `desktop` or `telegram-desktop`. The renderer records page, connection, conversation, Plan and Activity review events, plus `telegram_bot_connected` when Settings › Telegram saves a bot token, `telegram_paired` when a pending pairing code turns into a paired user (once per code) and `telegram_disconnected` when Remove deletes the bot (the on/off switch is not a disconnect), shows the setup line, the one-time notice card with an 8-second Undo, and the new Settings › Privacy section with a switch that locks off under `ENDURAGENT_TELEMETRY=0`, `DO_NOT_TRACK=1` or CI. Nothing is sent before the notice is answered or closed, and held events are dropped when sharing turns off. With `ENDURAGENT_NO_USAGE_PING=1` the off lines say the daily check-in is off too instead of claiming one. Unofficial builds, tests and dev runs send nothing unless a loopback fixture endpoint is set. Settings › Privacy's What we send list names the Telegram counts (connecting, pairing or removing a bot, and which bot commands are used, never what follows them), matching the privacy guide.
