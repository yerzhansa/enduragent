---
"@enduragent/engine": patch
"@enduragent/core": patch
"@enduragent/desktop": patch
---

User-facing: Coach chats on your Claude subscription are now saved in Enduragent's own folder, not in Claude Code's shared history.

Fixes chat QA finding 30 (2026-12-08). Coach turns and the desktop readiness checks now launch the Claude Code CLI with `CLAUDE_CONFIG_DIR=<athlete home>/claude-cli`, created with mode 0700. Session transcripts, `.claude.json` and CLI caches stay inside the Enduragent home, and `--resume` keeps working there. `CLAUDE_SECURESTORAGE_CONFIG_DIR` points sign-in back at the user's Claude folder (`""` for the default `~/.claude`, or the configured `config_dir`), so the subscription login keeps working. Version 2.1.220, the supported minimum, already reads this variable. After the upgrade, a chat whose saved session lives in the old folder rebuilds once from its history. The private working folder under the OS cache stays where it is, because the athlete-data guard from #637 forbids it inside the Enduragent home. The npm `setup` command's one-off readiness check still uses the default Claude folder.
