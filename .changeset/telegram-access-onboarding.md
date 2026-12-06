---
"cycling-coach": patch
"@enduragent/desktop": patch
"@enduragent/core": patch
"@enduragent/coach": patch
---

User-facing: If your config.yaml sets data_dir, the add-sender, remove-sender and list-senders commands and setup now use that folder, the one the running Telegram bot reads, so removing someone really ends their access.
User-facing: Two commands that change the bot's allowed senders at the same moment can no longer undo each other's change.
User-facing: A failed save of the allowed senders no longer locks everyone out of the Telegram bot until it restarts, and add-sender now finishes an interrupted reset instead of refusing.
User-facing: The desktop app can reset or reconnect its Telegram bot even when the saved list of allowed senders is damaged.
User-facing: remove-sender no longer locks out an owner you set through an environment variable when no sender list is saved yet, and no longer fails on an older sender list.
User-facing: When the bot asks for your pairing code, it now shows the code only once Telegram is ready for it, so a code you send right away is no longer lost, and the bot no longer trips over its own pairing step when it starts.
User-facing: Pressing Ctrl+C while the bot waits for your pairing code now skips pairing and starts the bot, as the prompt says, and the prompt shows the real waiting time. Closing the input at the "save this as the owner?" question now answers no at once instead of waiting five minutes.
User-facing: If setup fails or you press Ctrl+C after it saved your settings, it no longer offers to delete keys in 1Password or Keychain that your settings now use. If you choose not to overwrite your settings, setup lists the new keys it created so you can delete them.

Fixes ACC-1, ACC-2, ACC-3, ACC-4, ACC-5 and ACC-7 from the `verify-telegram-access-capture` TLA+ models, whose nine rules now all hold as permanent guards. A lock that vanishes before inspection is retried, and only the holder of an exclusive reclaim claim named after the exact stale lock content may unlink it. Claims are written to a temp and linked into place, so a crash never leaves an empty claim behind. The in-memory access fence is marked after the marker is written and lifts once another process replaced the allowlist and removed the marker. Recovery reads treat a corrupt file as absent, and `addSender` recovers a pending fence. The CLI and setup resolve `configuredDataDir()`. `captureAndPersistOperator` prints the code in `onStart`, awaits a caught `bot.stop()`, and reports `skipped` and `polling-failed`. Setup clears `ctx.createdThisRun` once `config.yaml` is committed.
