---
"cycling-coach": patch
"@enduragent/engine": patch
"@enduragent/sport-cycling": patch
---

User-facing: Fixes failures when creating training plans and preparing calendar workouts in the cycling coach, including Google Gemini model errors, false verification failures on training plans, and dropped retries or explanations when a workout change cannot be staged right away.

Removes the recursive JSON schema loop from `prepare_workout_changes` while keeping runtime JSON validation for non-authored edit structures, raises the workout preparation assessment output budget to 2048 tokens with explicit rules separating training plans from calendar workout edits, allows bounded pre-staging retries and verified honest explanations on declined or incomplete submissions without relaxing post-staging safeguards, and aligns the intervals.icu skill and `prepare_workout_changes` tool description.
