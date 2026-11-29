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

FtpFacts now come from the store: the connection, the one FTP, whether a Ride settings record landed, and the latest wellness eFTP, rounded once. The first Approve rereads intervals.icu, writes the chosen FTP with the full Ride record when none is there, uses intervals.icu's FTP when one appeared (the same number included, with no write and no ftp_accepted row), uses the store's synced FTP when the reread fails, and returns ftp-not-set otherwise, leaving the delivery waiting. Before the write, plan_start_ftp records that this Plan is setting the FTP, and nothing is written if that record fails. A later reread that finds the chosen number counts it as set by this Plan, also at Retry or after a crash, and never for another Plan. The ftp_accepted row and the Plan's written outcome are recorded in one transaction right after the write, so both stay when the Approve is then refused or the Plan ends. Migration 040 widens ftp_accepted with plan-estimate and plan-typed bases and adds plan_start_ftp for the first Approve's attempt and outcome. A settings sync runs before the first weeks are sent only when intervals.icu's FTP is not in the store yet; after a write they go out at once. The Approve sheet gains a Your FTP block that stays through a Replace's removal, setting-ftp and ftp-failed states, and "Send with targets by feel" unless intervals.icu already has an FTP; the Calendar gains a first-Plan banner after Not now and the chosen FTP on workout cards until Approve.
