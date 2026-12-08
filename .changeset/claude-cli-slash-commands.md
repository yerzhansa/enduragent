---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/engine": patch
"@enduragent/i18n": patch
---

User-facing: Messages that start with a slash, like /status, now reach your coach when it runs on your Claude subscription, which needs Claude Code 2.1.248 or later. The chat command menu no longer lists /review; review a ride from its Activity review or Ride debrief card.

The Claude Code CLI ran a leading-slash message as its own command: /status got a canned "isn't available in this environment" reply and /review ran its code-review skill, which called Bash, Read, Glob and Grep in the coach workspace. `buildQueryOptions` now sets `verbatimPrompts` and `--disable-slash-commands`, and `CLAUDE_CLI_VERSION_FLOOR` moves from 2.1.220 to 2.1.248, the first CLI that honours `verbatimPrompts`. Telegram and the CLI keep their /review command.
