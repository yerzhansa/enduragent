---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/core": patch
"@enduragent/coach": patch
"@enduragent/i18n": patch
---

User-facing: Enduragent on your computer now sends anonymous usage data, like which pages you open, and tells you so once in setup or above Chat. It never sends your messages, Plan, rides or keys, and you can turn it off any time in Settings › Privacy.

Wires ADR-0091 usage events into the desktop app. Main owns the notice state, records `app_opened`, validates every renderer event against an allowlist and the catalog schemas, and passes the resolved endpoint to the coach process, which records `coach_reply_finished` per turn as `desktop` or `telegram-desktop`. The renderer records page, connection, conversation, Plan and Activity review events, shows the setup line, the one-time notice card with an 8-second Undo, and the new Settings › Privacy section with a switch that locks off under `ENDURAGENT_TELEMETRY=0`, `DO_NOT_TRACK=1` or CI. Nothing is sent before the notice is answered or closed, and held events are dropped when sharing turns off. With `ENDURAGENT_NO_USAGE_PING=1` the off lines say the daily check-in is off too instead of claiming one. Unofficial builds, tests and dev runs send nothing unless a loopback fixture endpoint is set.
