# Enduragent Desktop Features

| Feature | Page |
|---|---|
| Chat and past chats | [`chat-history.md`](chat-history.md) — current Chat streaming, history paging, and read-only Past chats use renderer `vitest`, isolated Playwright, and macOS CDP `vitest`. |
| Setup | [`setup.md`](setup.md) — first-run language/Setup gate, AI lanes, Intervals.icu browser sign-in or saved rides, and Settings Setup use renderer/desktop `vitest`, the macOS CDP first-run fixture, and isolated Playwright. |
| Settings connections | [`settings-connections.md`](settings-connections.md) — Settings-owned coach, Intervals.icu, and Telegram connection management use renderer/desktop `vitest` plus isolated Playwright; native Windows rows are `vm-only`. |
| Shell lifecycle | [`shell-lifecycle.md`](shell-lifecycle.md) — launch, window, sidebar shell, tray, and quit scenarios use desktop/renderer `vitest`, isolated Playwright fixtures, and `vm-only` native Windows rows. |
| Calendar | [`calendar.md`](calendar.md) — Calendar four-week grid, Plan creation and Plan changes in Chat, workout sheet (including workout archive export), approvals, moves, intervals.icu change reconciliation, cleanup banner, and Plan details use renderer/desktop `vitest` and isolated Playwright. |
| Activity review | [`activity-review.md`](activity-review.md) — Activity review rides, match confirmation, coach verdicts, planned-vs-done, power zones, One FTP, race review, sidebar sync chip, first sync, ride import, and retained export contracts use renderer/desktop `vitest` and isolated Playwright; native Windows rows are `vm-only`. |
