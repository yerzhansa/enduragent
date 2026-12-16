---
"@enduragent/coach-contract": patch
"@enduragent/core": patch
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

Adds the main-process side of Free Coach, still hidden in builds with no Google client ID: the Google loopback sign-in, the Credits grant, catalog and erase calls, an encrypted key slot that Settings does not list, sign out, account delete, the switch to another AI, and the IPC and preload bridge that the window will use. Free Coach requests never get the OpenRouter free route, and a credential store reset reports the lost key.
