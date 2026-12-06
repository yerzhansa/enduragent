---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Plan creation no longer leaves a stuck Activate dialog, mixes up your limits when the card changes while they are read, keeps saving answers after the coach rejects one, or brings back a Plan you discarded. You can't change a step or discard while your typed limits are being read.

Fixes findings PCR-1, PCR-2, PCR-3, PCR-4 and PCR-6 of `verify-desktop-chat-plan-creation`. `openActivate()` re-checks the draft after `plan.list`, `readLimits()` drops a reply for a replaced Limits editor, `drainCommands()` clears the queue on a rejected command, `install()` forgets a lost `startCommandId`, and `edit()` and `openDiscard()` refuse while a write or a limits read is in flight. PCR-5 (`/plan` under a dialog or Answer Check) follows after ADR-0093's controller change.
