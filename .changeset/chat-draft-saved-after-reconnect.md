---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: If the app loses its connection to your coach while you are typing a message, the chat box no longer keeps saying "Couldn't reach the coach" after the connection comes back. Your message is saved again by itself and stays in the box, with no restart needed.

The chat controller remembers the text and revision of a draft save that failed and saves it again when the coach connection provider opens a new connection, unless a newer save has started or the message was sent since. If that save fails too, the error stays and the next connection tries again. A Stop request that fails also clears its in-flight guard so pressing Stop again resends it.
