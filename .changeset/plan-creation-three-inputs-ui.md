---
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
---

User-facing: Making a new Plan now takes three steps and shows the Plan as you go.

ADR-0094 slice 3. The Coach page's Plan creation card asks for a Goal, your usual week and anything to plan around, then shows a live Draft with chips for start date, hours, ride days, longest ride and FTP, quick changes, Discard and Activate Plan. The composer stays open during Plan creation. Two new usage events, `plan_creation_step_reached` and `plan_creation_week_accepted`, are listed on the privacy page and in `guides/privacy.md`; `plan_created` is counted only when a Plan is activated.
