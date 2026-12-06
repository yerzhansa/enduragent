---
"cycling-coach": patch
"@enduragent/engine": patch
---

User-facing: Asking the coach to add or change calendar workouts fails less often. A brief connection hiccup, a workout set prepared at the very end of a long reply, or a workout the coach could not build and explains honestly no longer ends in a generic "couldn't prepare" message, and the coach's automatic second try now really prepares the missing workout. Pressing Stop right after the coach saved something now shows as a stopped reply instead of an error.

Fixes findings WP-1 to WP-5 from `verify-workout-preparation-turns`. A retryable LLM error taints the workout session only when preparation was attempted (`failAttempt()`). An aborted turn is rethrown before the tainted-by-writes branch. A pre-staging error goes through the declined-reply honesty check. A set staged with `finishReason: "tool-calls"` is accepted and committed. The correction prompt is sent as a `user` message so codex, claude-cli and codex-agent all receive it. Workout checks now use their own `cacheKey` (`<chat key>:workout-assessment`), so a claude-cli check no longer resumes or evicts the chat's pooled session. The TLC model now holds all eight rules as permanent guards.
