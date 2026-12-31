---
"@enduragent/desktop": patch
---

Start the download of training data again when a Disconnect of intervals.icu stopped it and then did not go through: a reply had started, the settings file could not be written, or the 25 seconds passed. The new rides come first, and then the download of the older training data goes on. A sync that waits behind such a Disconnect is no longer stopped.

User-facing: If disconnecting intervals.icu does not go through, the sync that it interrupted now runs again by itself, so your new rides still arrive.
