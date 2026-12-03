---
"@enduragent/desktop": patch
"@enduragent/i18n": patch
---

User-facing: Chat's Training context now says "1 cycling activity" instead of "1 cycling activities" when you rode once in the last 7 days.

The English `chat.trainingContext.activities_one` used the plural noun. The 12 translated catalogs that have a `_one` form already used the singular, so only their `sourceHash` moves to the new English text.
