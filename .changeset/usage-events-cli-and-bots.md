---
"cycling-coach": patch
"@enduragent/core": patch
"@enduragent/coach": patch
"@enduragent/coach-contract": patch
"@enduragent/i18n": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Cycling Coach in the terminal and the Telegram bot now send anonymous usage counts, such as app opened or message sent, never your messages, Plan or rides. The bot also counts when a Telegram user is paired and which command an allowed user sends (`/status`, `/workout`, `/plan`, `/review`, `/sync`, `/feedback`, or "other" for any other command), never what follows the command. They say so when they start, and `ENDURAGENT_TELEMETRY=0` or `DO_NOT_TRACK=1` turns it off. The full list is in `guides/privacy.md`.

Adds the ADR-0091 usage-event client. The event catalog and wire validation live in `@enduragent/coach-contract` and match the merged `events.enduragent.icu` Worker byte for byte (a vendored copy of the Worker runs in the contract test). `@enduragent/core` adds the env and CI gate, the hashed install ID, the sender (no retries, 5 s timeout, 429 pause), the desktop state file with an in-memory buffer until the notice is acknowledged, and the desktop-hosted bot recorder that follows that state. Only the bundled `cycling-coach` build (npm package and Docker image) posts to the official endpoint; source runs, tests and any process with `NODE_ENV=development|test` or `VITEST` send nothing unless a loopback fixture endpoint is set. Turning sharing off drops held, queued and in-flight events. The catalog also has the four Telegram events: `telegram_bot_connected` and `telegram_disconnected` (desktop surface only), `telegram_paired` (desktop and both bot surfaces) and `telegram_command_used` (both bot surfaces, with `command` limited to `TELEGRAM_COMMANDS`). Core counts commands inside the redelivery-dedupe middleware, after the access check, and the self-hosted bot sends `telegram_paired` when operator capture (in `setup` or at first start) or `add-sender` adds a Telegram user, showing the one-time usage notice first. The daily version check and the desktop heartbeat are unchanged and keep running when usage data is off. No desktop UI changes here; the desktop app does not send usage events yet.
