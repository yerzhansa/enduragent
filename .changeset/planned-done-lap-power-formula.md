---
"@enduragent/desktop": patch
"cycling-coach": patch
---

fix(engine): average a lap's power in Planned against done over every recorded second, as the Laps table does

User-facing: In Activity review, a lap's Done power in Planned against done now counts a second with no power reading as 0 W, so it matches the Laps table when a power meter drops out.
