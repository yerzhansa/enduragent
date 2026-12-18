---
"@enduragent/desktop": patch
---

Every place the app moves keyboard focus on its own now asks the same check, so a late result, a new card or a closing panel no longer takes focus from where the athlete moved it. A check fails the build on any new direct focus call. After Sign out of Free Coach, a click elsewhere no longer pulls focus back to Change, and focus no longer hops through the Setup heading.

User-facing: When you move keyboard focus somewhere else while something loads or saves, focus now stays where you put it.
