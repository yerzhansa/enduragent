---
"@enduragent/desktop": patch
---

After the delete of an AI provider's key that ended with an error, ask the coach once, for at most 10 seconds, if it still has a key for that provider. When it has none, the delete worked and the saved key is deleted. Until now the app sent the saved key again.

User-facing: A deleted AI provider key no longer comes back by itself when the app missed the coach's answer.
