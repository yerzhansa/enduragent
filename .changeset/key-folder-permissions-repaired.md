---
"@enduragent/desktop": patch
---

Set the mode of the credential folder back to 0700 at the start when the folder belongs to the athlete, is a real folder and only its mode is wrong. Do the same for the old Telegram folder, whose mode locked every key too.

User-facing: Saved keys open again after another tool changed the permissions of their folder, for example during a restore. Before, every key said "Enter again" and could not be saved or removed.
