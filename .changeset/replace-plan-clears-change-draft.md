---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: If you asked the coach to change a workout and then replace or end your Plan before sending it, Chat now drops that unsent change request and brings back what you were typing before, the same as pressing Cancel.

Replace Plan (`detailsActions.replace`) and End Plan (`ended`) in `calendar/wiring.ts` now call `leavePlanChange`, which closes Plan Change mode with `closePlanChange()` unless the request is being sent or a check is pending. Before, Replace opened Plan creation with the change request still under the Plan Change strip, and Send after Later asked for a Plan Change on the Plan being replaced. The `verify-calendar-wiring` calendar-sheets model gains the `UnsentChangeDroppedOnReplaceOrEnd` rule.
