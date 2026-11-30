---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: After a sync brings a new FTP from intervals.icu, editing your FTP answer in Plan creation now shows the new FTP. On Activity review, the FTP history sheet no longer shows an earlier FTP while it opens, no longer comes back open after you leave the page, no longer brings back your old FTP and the coach's proposal when a sync runs while you set a new one, and says "Your FTP in intervals.icu is now …" only while that is still your FTP.

A sync now rereads Plan creation whenever the FTP question is open or already answered. The FTP sheet waits for a fresh read before showing anything and says when that read fails, while Next on the page keeps the earlier read. The sheet closes when the athlete leaves or returns to Activity review, holds background reads until an answer lands and then reads once, and clears its notice when the FTP history changes, so the rides list is read again.
