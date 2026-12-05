---
"@enduragent/i18n": patch
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: When a window of the app breaks, it now shows a page where you can restart Enduragent or send us a crash report, and see exactly what the report holds before you send it.
User-facing: If the app closed unexpectedly, the next time you open it a card above the message box asks whether to send the report. Nothing is sent unless you click, and unanswered reports are deleted after 30 days.

Desktop crash reports (ADR-0091 boards 3 and 4) go to Sentry through `@sentry/core` 11.16.0, loaded only on the athlete's click. The main process builds one crash record, and both the on-screen preview and the Sentry event come from it: error type, stack frames cut to `app:///…`, app version, OS name and major version, and the time to the minute. No message, breadcrumbs, contexts, user, IP inference, sessions, client reports or minidump upload. Main-process errors are watched with `uncaughtExceptionMonitor` and window crashes with `render-process-gone`; both save a report locally for the next launch. The DSN comes from `ENDURAGENT_SENTRY_DSN` at build time and must be a US-region ingest address; without it the app saves nothing and offers no Send button or card. Each launch saves the same error once and at most five reports.
