---
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/engine": minor
"@enduragent/desktop": minor
---

User-facing: The coach now sees each Plan workout's steps and purpose when you ask about your Plan, and knows whether those steps have an FTP behind them.

The planning read maps a workout's stored `content` to an English `purpose` (the Calendar card's "why" sentence) and to `targets`, its steps on one line in % of FTP only, for example `warm-up 10m 45-65%; 3x (6m 88-94%, 3m 50%); cool-down 8m 45%`. Steps that would pass the 2,000-character limit are left out rather than failing the read. Workouts without content keep the old mapping, and `guidance` is never mapped. The Plan gains `ftpKnown`, read from the store's own athlete, and the `read_plan_reference` description says what `targets` and `ftpKnown` mean.
