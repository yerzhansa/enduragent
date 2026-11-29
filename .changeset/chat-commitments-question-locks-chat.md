---
"@enduragent/desktop-renderer": patch
"@enduragent/desktop": patch
---

User-facing: While Plan creation asks about fixed commitments or time off, the chat box is locked and says to finish the Plan question first, as it does for every other Plan question. A message already waiting sends once you answer.

The commitments question was the one Plan question that left Chat open. The opening dates from #943, when chat text could count as the commitments answer; #1009 removed that path and kept the opening, so chat text there only reached the coach as ordinary chat. The controller and the Chat adapter now share one rule: an open Plan question or open answer editor blocks chat unless Plan creation is paused.
