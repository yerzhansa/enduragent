---
"@enduragent/core": patch
"@enduragent/coach": patch
"@enduragent/coach-contract": patch
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/i18n": patch
---

User-facing: Signing in to intervals.icu with the browser now lets the app change your FTP, so Set on FTP history and the first Approve of a Plan can set it. If you signed in before this version, the app says intervals.icu did not let it change your FTP and offers Sign in again, instead of saying intervals.icu did not answer or is not connected.

The browser sign-in asked intervals.icu for `SETTINGS:READ`, so every `PUT /athlete/{id}/sport-settings/{id}` from One FTP and from the Plan's start FTP came back 403. `INTERVALS_OAUTH_SCOPE` in `@enduragent/core` now asks for `SETTINGS:WRITE` and is the only scope the desktop sends, acceptance sign-ins included. A contract test lists every non-GET intervals.icu call in the source with the scope it needs and fails when a new one appears or the scope does not grant it. The sport-settings port reports its credential kind; a 403 on the FTP write with a browser sign-in is the new `not-allowed` outcome on `ftp.confirm` and the new `not-allowed` start-FTP failure on Approve. An API key keeps `unavailable` and `signed-out`. The FTP history notice shows a Sign in again button and the Approve sheet shows Sign in again instead of Retry; both open Settings and start the same browser sign-in as the sidebar. The test fakes for intervals.icu sport settings now refuse a write the grant does not allow.
