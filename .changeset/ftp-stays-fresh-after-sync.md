---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: After a sync brings a new FTP from intervals.icu, editing your FTP answer in Plan creation now shows the new FTP. On Activity review, the FTP history sheet no longer shows an earlier FTP while it opens, no longer comes back open after you leave the page, and keeps "FTP set to …" only while that is still the FTP.

A sync now rereads Plan creation whenever the FTP question is open or already answered. The FTP sheet waits for a fresh read before showing anything (Next on the page keeps the earlier read), closes when the athlete leaves or returns to Activity review, ignores background reads while an answer is being written, and clears its notice when the FTP history changes, so the rides list is read again.
