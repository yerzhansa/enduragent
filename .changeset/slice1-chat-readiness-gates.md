---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Coach retry, decision, and AI-backed plan controls now stay disabled until an AI is connected instead of failing or doing nothing on click, while local queue removal, discard, and skip keep working without an AI.

Fixes the remaining ADR-0095 Slice 1 readiness gate mismatches across Coach UI and controller: disables `Retry message` (`Notice`, `Transcript`), Coach Decision answers and saved-choice retry (`CoachDecisionPanel`, `controller`), and AI-backed Plan Change / Plan Creation limit translation (`PlanChangeCards`, `AnswerCheckCard`, `LimitsStep`, `controller`) when `setupReady` is false; clears the idle recovering spinner for pending saved choices waiting for AI; enforces `setupReady => canType` and keeps failed first-launch language saves in store state; and retries failed chat launch probes on daemon recovery when no AI is configured.
