---
"@enduragent/desktop": patch
---

When the app cannot use its key folder, find that cause in the main process and hand it to the window as a typed reason. Every place that saves, reads or removes a key names the folder and says what to do.

User-facing: When Enduragent can't use the folder where it keeps your keys, it now names that folder and says how to fix it. Before, it blamed macOS encryption or told you to try again.
