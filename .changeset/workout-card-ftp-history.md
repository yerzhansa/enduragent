---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: The workout card on the Calendar now has an FTP history button next to the FTP line, which opens your FTP history over the Calendar without leaving it.

`WorkoutContentDetail` puts an outline FTP history button (the Activity review FTP line's `activity.review.ftp.open` key and `registerFtpOpener` focus return) on the known-FTP line, and `CalendarView` renders the existing `FtpSheet` from the shared `ftpPanel` store under the Calendar header. The sheet closes when the workout card closes or Calendar unmounts, so it never carries over to Activity review. The pending and by-feel FTP lines keep no button, as on the G11 board.
