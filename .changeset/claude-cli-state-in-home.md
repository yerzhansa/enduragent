---
"@enduragent/engine": patch
"@enduragent/core": patch
"@enduragent/desktop": patch
---

User-facing: On Mac and Linux, new coach chats on your Claude subscription are saved in Enduragent's own folder, not in Claude Code's shared history.

Fixes chat QA finding 30 (2026-12-08). Coach turns and the desktop readiness checks now launch the Claude Code CLI with `CLAUDE_CONFIG_DIR=<athlete home>/claude-cli`, created with mode 0700. Session transcripts, `.claude.json` and CLI caches stay inside the Enduragent home, and `--resume` keeps working there. Sign-in credentials and the OAuth refresh lock stay in the user's Claude folder by design. Transcripts written before this change stay where they were. `CLAUDE_SECURESTORAGE_CONFIG_DIR` points sign-in back at the user's Claude folder (`""` for the default `~/.claude`, or the configured `config_dir`), so the subscription login keeps working. Version 2.1.220, the supported minimum, already reads this variable. After the upgrade, a chat whose saved session lives in the old folder rebuilds once from its history. The private working folder under the OS cache stays where it is, because the athlete-data guard from #637 forbids it inside the Enduragent home. Windows keeps the user's Claude folder for now: newer CLI builds read a Windows Credential Manager switch from that folder's `.claude.json`, so a fresh folder could hide the sign-in. That needs a check on Windows first. The npm `setup` command's one-off readiness check also still uses the default Claude folder.
