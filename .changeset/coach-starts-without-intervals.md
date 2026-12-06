---
"cycling-coach": patch
"@enduragent/core": patch
---

User-facing: The terminal coach and the Telegram bot now start even when intervals.icu can't be reached, and pick it up again once it is back.

Fixes B1 from the release #1420 verification. `runBinary` opened workout approvals with `await openWorkoutChangeSets`, whose first step is an intervals.icu account check, so an unreachable intervals.icu made boot exit 1 with `[agent] fatal` in CLI and Telegram mode. The open now goes through `openWorkoutChangeSetsWhenReachable`: when intervals.icu answers, boot gets the same service as before; when it doesn't, boot logs `workout_approvals_unavailable_at_start` and continues with a wrapper that opens the service on the next call that needs intervals.icu (`readPending`, `prepare`, `resolve`). Until then, end-of-turn `settleTurn` and an incomplete `prepare` are no-ops, `review` and `acknowledgeDelivery` return nothing, and a `/start` discard is kept and applied once the service opens.
