---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Coach replies now show bullets, numbers and clearly marked links, and they stay formatted while the coach is still typing, so the reply no longer jumps when it finishes.

Coach reply lists get `disc` and `decimal` markers in `--ink-2`, and links use `--brand` with an underline. The stream buffer paints through `renderCoachMarkdown` at most once per animation frame and holds back a trailing block marker with no content yet, so the streamed DOM matches the finished reply.
