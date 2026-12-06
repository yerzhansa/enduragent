---
"cycling-coach": patch
"@enduragent/desktop": patch
"@enduragent/core": patch
---

User-facing: When another app is already using the port that ChatGPT sign-in returns to, setup now asks you right away to paste the address from your browser instead of waiting two minutes first.
User-facing: If setup cannot open a browser for ChatGPT sign-in, it tells you to copy the sign-in link instead of closing.
User-facing: If the Telegram bot could not send you a new-version notice, it tries again at the next daily check, and chats that already got the notice do not get it twice.
User-facing: On Windows, the Telegram bot now finds your allowed chats, so they get new-version notices and list-senders shows their conversations.
User-facing: Your coach now learns when your intervals.icu data has gone stale, even when nothing new arrived since the last sync.
User-facing: After your computer's clock jumps back, for example after sleep, requests to intervals.icu no longer stall until the clock catches up.

`runCodexLogin` keeps the `callbackAvailable` flag from `onAuth` and skips the 120 s callback wait when port 1455 could not be bound, and the browser opener handles both a synchronous spawn failure and the child's async `'error'` with a `log.warn`. `notifyNpmTelegramUpdate` stores the notified chat ids per version in `update-notice.json`, written after each delivery, and still honours an old `last-notified-version` stamp for that version. `enumerateTelegramSessions` takes the platform and the known senders, and on win32 looks up the `sha256("telegram:<id>")` file names `ChatStore` writes; session line counting moved from `allowed-senders.ts` to `telegram-sessions.ts`. `fetchStreams` stops at the first `RateLimit` result and keeps the streams it already has. The run-sync skip-write compares metadata other than `last_updated` too. The shared intervals.icu request bucket measures time with `performance.now()`.
