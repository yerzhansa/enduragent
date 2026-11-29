# Training

## Sub-features

- Training has no page of its own. Training data reaches the athlete through Setup, the sidebar sync chip, Chat, the Calendar, and Activity review. Manifest surfaces: `training-setup`, `first-sync`, `training-import`, `training`, `training-export`, and `training-sync`.
- Setup and first sync: [`setup.md`](setup.md) owns the Setup scenarios; Training owns `training.first-sync.provider-backfill`, `training.first-sync.file-only`, and `training.first-sync.failure-recovery`.
- Training context recovery: `training.view.context-recovery`.
- Import, export, and sync: `training.import.progress-results`, `training.export.activity-formats`, `training.sync.lifecycle`, and `training.sync.protocol-failure`. Setup shows the ride import status while it owns the import. The sidebar owns the sync action (**Sync now** before the first success, **Sync** after), and the Calendar workout card proves `training.export.workout-formats`.

Fixture/profile: isolated renderer state with synthetic fixture dates and no athlete profile or credentials. Supported executors: renderer and desktop `vitest`; native Windows scenarios remain `vm-only`.

## How to get to it (user POV)

- Complete Setup. Use **Import ride files** in Setup, or drop ride files onto the window.
- Use the sidebar sync action (**Sync now** when training has never synced, **Sync** after a successful sync).
- Open a workout on **Calendar** and choose **Export this day’s workouts** to save that day as a ZWO, MRC, ERG, or FIT archive.

## Driving it with verify-enduragent

```bash
pnpm --filter @enduragent/desktop-renderer exec vitest run tests/training-context.test.ts tests/training-sync.test.ts tests/training-export.test.ts tests/training-export-controls.test.tsx tests/calendar-workout-surface.test.tsx tests/ride-import.test.ts tests/ride-import-adapter.test.ts tests/sidebar-surface.test.tsx tests/first-sync.test.ts
pnpm --filter @enduragent/desktop check:verification-catalog
```

Require the renderer run to show training-context refresh recovery, truthful ride import stages and counts, sidebar sync recovery with a disabled-chip focus fallback, the ride export request, the Calendar workout archive request in every format, provider-backed first sync, and file-only first sync skipping provider sync. Require the catalog command to validate the frozen Training manifest and its deterministic citations; it does not execute the mapped behavior.

## Gotchas

- Setup must be complete before Main navigation is available; use the Setup feature page for the `training-setup` surface.
- Renderer tests use isolated state and mocked actions. They do not exercise real credentials, provider data, native file dialogs, or an installed application.
- `training.windows.ride-import-native` and `training.windows.export-native` require an installed Windows VM and have no deterministic citations.
- No Training-owned Playwright, CDP, or other live-driver flow is proved by the mapped Training tests or fixture.
