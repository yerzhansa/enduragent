---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/i18n": patch
---

User-facing: While Plan creation holds Chat, Retry on a message that didn't go through is now shown as unavailable, with a line that says what to do: finish the Plan questions or choose Later, or finish checking your Plan answer. Before, Retry looked ready but did nothing.

The chat surface gains `retryWaitsForPlan` (`"question" | "correction" | null`), computed in the chat view adapter from the same Plan creation lock that disables the composer, in the same order as the composer placeholder. The Retry button in the notice and the Retry icon on the failed message are disabled while it holds, and each shows `chat.notice.retryAfterPlanQuestions` or `chat.notice.retryAfterPlanCorrection`. The controller's refusal is unchanged.
