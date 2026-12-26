---
"@enduragent/desktop": patch
---

When Claude refuses a reply on the Claude sign-in route, the app now reads the status the Claude CLI reports. A rejected model is reported as an unavailable model and a rejected request as a rejected request. Before, both were treated as a Claude outage and retried.

User-facing: If Claude can't use the chosen model, the app now says the model is unavailable instead of saying Claude is having trouble.
