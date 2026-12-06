---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Plan creation no longer leaves a stuck Activate dialog, mixes up your limits when the card changes while they are read, keeps saving answers after the coach rejects one, or brings back a Plan you discarded. You can't change a step or discard while your typed limits are being read, and /plan does nothing while a Plan creation dialog or a Plan change check is open.

Fixes all six findings of `verify-desktop-chat-plan-creation`. `openActivate()` re-checks the draft after `plan.list`, `readLimits()` drops a reply for a replaced Limits editor, `drainCommands()` clears the queue on a rejected command, `install()` forgets a lost `startCommandId`, `edit()` and `openDiscard()` refuse while a write or a limits read is in flight, and `openPlanCreation()` refuses while `planCreationFlow.blocksWork()` or `pendingChangeCheck()` is set.
