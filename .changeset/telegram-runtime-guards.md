---
"cycling-coach": patch
"@enduragent/desktop": patch
"@enduragent/core": patch
"@enduragent/coach": patch
---

User-facing: While /sync talks to intervals.icu, the Telegram bot keeps answering your other messages and buttons.
User-facing: A message you send just before /start still gets its answer first. Messages you send while /start is running go to the new conversation, and buttons from before /start do nothing, even if you tap them while it is still running.
User-facing: If approving a workout change or confirming an action from a Telegram button fails, the bot now tells you, and tapping a workout button twice no longer applies the change twice.
User-facing: Typing resend in Telegram now also re-sends a confirmation you have not answered yet.
User-facing: Messages that reach the bot while it is stopping are no longer lost. Telegram sends them again when the bot starts.
User-facing: The desktop app no longer shows the Telegram bot as working while Telegram is refusing its requests.
User-facing: When you connect a Telegram bot, the app stops waiting after 15 seconds if Telegram does not answer, and a mistyped bot token is reported as invalid.
User-facing: If the bot cannot save your language choice, the language button no longer keeps spinning, and choosing Automatic always brings back the command menu in your language.

Fixes TG-2 to TG-7 from `verify-telegram-runtime`, whose eleven rules now all hold as permanent guards. `getUpdates` health checks `result.ok`; a sealed generation drops the rest of grammY's batch before `dispatchNewUpdates`; offsets run before the slash flush; `flushBufferedChat` runs in `buf.scope`; `stopPolling` shares one in-flight stop and `stopCurrentGeneration` marks stopped inside tracked work; `release()` keeps `#current`; `makeBotShutdown` runs cleanup after a failed stop. `/start` and `/sync` run in `dispatch()`, `/start` holds the engine-start slot through reset, discard and clear, and `wc:`/`cg:` taps queue behind it. `runTurn` claims its engine-start slot before the sender check.
