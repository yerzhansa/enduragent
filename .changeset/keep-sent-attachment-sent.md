---
"@enduragent/kernel": patch
"@enduragent/desktop": patch
---

User-facing: If the app's stored copy of a ride you attached in Chat goes missing, Retry on that message now uses the ride that was already imported instead of failing.

The startup attachment check fails an attachment whose stored file is missing only while the attachment is still in flight. Attachments that are already `imported` or `sent` keep their status, because the status table treats `sent` as terminal and an imported ride no longer needs its file.
