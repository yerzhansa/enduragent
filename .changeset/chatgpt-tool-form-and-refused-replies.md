---
"@enduragent/desktop": patch
---

Send the coach's Plan reading tool with one object as its input form, so that a provider that accepts only object forms no longer answers HTTP 400 to every message. Remember a refused reply until a reply completes, so that a passed connection check alone no longer counts as proof that replies work.

User-facing: Fixed a cause of "ChatGPT refused this request." that could stop every reply with ChatGPT sign-in or your own AI key.
User-facing: After a refused reply, the app now keeps warning that replies may fail until a reply goes through again.
