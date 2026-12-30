---
"@enduragent/desktop": patch
---

On a Mac, when the app cannot use its key folder, find that cause in the main process and hand it to the window as a typed reason. Every place that saves, reads or removes a key names the folder and says what to do. Windows keeps its old messages, because a Store install does not know the real path of the folder.

User-facing: On a Mac, when Enduragent can't use the folder where it keeps your keys, it now names that folder and says how to fix it. Before, it blamed macOS encryption or told you to try again.
