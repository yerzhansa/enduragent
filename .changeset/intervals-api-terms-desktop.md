---
"@enduragent/core": patch
"@enduragent/i18n": patch
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Before you sign in to intervals.icu, the app now says what it reads, what it writes, what it sends to the AI that powers your coach, and how to disconnect, with a link to the privacy policy.
User-facing: The desktop app no longer syncs with a pasted intervals.icu API key. Sign in with intervals.icu once to keep syncing; your rides, Plans, reviews and notes stay on your computer.

Desktop retires stored intervals.icu values that are not `intervals-oauth:` sign-ins: the credential vault keeps them stored with a new `retired` runtime state, never applies them to the Coach on launch, replay or retry, and refuses to activate one; the generic credential write IPC refuses a pasted key for the `intervals-icu` slot. Completing the browser sign-in replaces the stored value. The CLI and Telegram bot `config.yaml` and `INTERVALS_API_KEY` paths are unchanged.

Every "Sign in" and "Sign in again" entry point (Settings row, sidebar sync chip, Activity review notice, FTP and Approve notices) now opens the Settings sign-in panel, which shows the disclosure above the Sign in button, instead of starting the browser sign-in directly. The sidebar chip and Activity review show a calm pasted-key notice in place of the sync failure.

Every intervals.icu client built by `@enduragent/core` (sync, abortable reference reads and chat tools) now shares a per-credential Retry-After gate: after a 429, requests for that credential get a local 429 with the remaining wait until the Retry-After (seconds or HTTP date, 10 seconds when absent, at most one hour) passes. The CLI and Telegram bot use the same clients, so they wait out a Retry-After too.
