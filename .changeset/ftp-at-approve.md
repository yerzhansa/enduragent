---
"@enduragent/coach": minor
"@enduragent/coach-contract": minor
"@enduragent/desktop": minor
"@enduragent/desktop-renderer": minor
"@enduragent/engine": minor
"@enduragent/i18n": minor
"@enduragent/kernel": minor
---

User-facing: An FTP you choose while building a Plan in Chat is set in intervals.icu when you approve your first two weeks, and no workout is sent before it is. If intervals.icu does not answer, nothing is sent and you can retry, send with targets by feel, or wait.

FtpFacts now come from the store: the connection, the one FTP, whether a Ride settings record landed, and the latest wellness eFTP, rounded once. The first Approve rereads intervals.icu, writes the chosen FTP with the full Ride record when none is there, uses intervals.icu's FTP when one appeared, and returns ftp-not-set otherwise, leaving the delivery waiting. Migration 040 widens ftp_accepted with plan-estimate and plan-typed bases and adds plan_start_ftp for the first Approve's outcome. A settings sync runs before the first weeks are sent. The Approve sheet gains a Your FTP block, setting-ftp and ftp-failed states, and "Send with targets by feel"; the Calendar gains a first-Plan banner after Not now and the chosen FTP on workout cards until Approve.
