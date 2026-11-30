# Shell lifecycle

## Sub-features

- Owned source entry points: `apps/desktop/src/main/index.ts`, `desktop-lifecycle.ts`, `windows-user-data.ts`, `development-user-data.ts`, `residency.ts`, `login-item.ts`, `start-at-login-ipc.ts`, `quit-coordinator.ts`, `startup-trace.ts`, `lifecycle-messages.ts`, and renderer shell `apps/desktop-renderer/src/app/App.tsx`, `apps/desktop-renderer/src/app/Shell.tsx`, `apps/desktop-renderer/src/app/views.ts` (five views: `chat`, `archive`, `calendar`, `activity-review`, `settings`), and `apps/desktop-renderer/src/ui/sidebar/Sidebar.tsx`.
- Owned scenario surfaces: `shell-bootstrap`, `shell-activation`, `shell-tray`, `shell-login`, `shell-power`, and `daemon-shutdown`, plus main-window creation, renderer shell settlement, sidebar view wiring, hidden test-window enforcement, and lifecycle error copy.
- Frozen Windows scenario-map rows: `shell.bootstrap.user-data`, `shell.bootstrap.app-identity`, `shell.single-instance.activation`, `shell.tray.window-residency`, `shell.tray.native-menu`, `shell.login.registration`, `shell.login.background-launch`, and `daemon.shutdown.quit-drain`.
- Supported executors: desktop and renderer `vitest` for executable behavior, desktop `vitest` for the frozen scenario map, and `playwright` for isolated development Electron launch (`apps/desktop/tests/e2e/desktop-launch.spec.ts`), five-page sidebar retirement checks (`apps/desktop/tests/e2e/sidebar-pages.spec.ts`), and renderer WebSocket reconnect (`apps/desktop/tests/e2e/window-rereads-after-reconnect.spec.ts`). `desktop-launch.spec.ts` also includes a hidden CDP startup-stage trace.

## How to get to it (user POV)

- Launch Enduragent from the operating-system app launcher or Windows Start menu. The main window settles into the language picker, the Setup gate, or the five-view app shell (**Chat**, **Past chats**, **Calendar**, **Activity review**, **Settings**) after startup readiness is known.
- Both macOS (left/right click) and Windows (right-click) open the native tray menu (**Open Enduragent**, **Settings…**, **Start in background at login** [omitted in Windows Store packages], and **Quit Enduragent**). On Windows, launching again brings the resident window forward, closing the main window hides Enduragent in the tray, left-click opens it, and **Quit Enduragent** exits after accepted work drains.
- A terminal background-service failure shows path-free recovery guidance to quit and reopen Enduragent.

## Driving it with verify-enduragent

```bash
pnpm --filter @enduragent/desktop exec vitest run \
  tests/main-window-creation.test.ts tests/desktop-lifecycle.test.ts \
  tests/windows-user-data.test.ts tests/development-user-data.test.ts \
  tests/residency.test.ts tests/login-item.test.ts tests/start-at-login-ipc.test.ts \
  tests/quit-coordinator.test.ts tests/lifecycle-messages.test.ts \
  tests/startup-trace.test.ts tests/desktop-test-window-hidden.test.ts
pnpm --filter @enduragent/desktop-renderer exec vitest run tests/shell.test.tsx
pnpm --filter @enduragent/desktop check:verification-catalog
ENDURAGENT_ACCEPTANCE_HIDDEN=1 pnpm --filter @enduragent/desktop test:e2e --workers=1 \
  tests/e2e/desktop-launch.spec.ts tests/e2e/sidebar-pages.spec.ts
```

Add `tests/e2e/window-rereads-after-reconnect.spec.ts` when changing renderer reconnect recovery.

Require Vitest to prove daemon-ready window construction and restore/show/focus activation order (source-order plus unit checks), Windows/dev `userData` binding, `app`/`gate`/`unknown` shell states across all five registered views, macOS/Windows tray residency and login-item registration, successful drain before normal exit, path-free startup/lifecycle error copy, and the hidden test-window guard. The catalog command proves frozen rows are valid and their deterministic citations exist; it does not execute the cited behavior.

Require `desktop-launch.spec.ts` test 1 to prove one isolated unpackaged Electron main and daemon utility process shows the **Enduragent** title, `#root`, a visible settled `app` or `gate` shell, no rendered athlete-home path, and the fixture-owned `userData` path. Require test 2 to trace hidden CDP startup stages through `main-window-navigated` with clean teardown (it does not prove `#root`/shell settlement, packaged or installed launch, a second process, native tray/menu interaction, close-to-tray, or explicit quit/drain). Require `sidebar-pages.spec.ts` to prove the five-view sidebar with old Plan/Training pages retired.

## Gotchas

- Run the skill's full Prepare build and Doctor first: Playwright drives `apps/desktop/out/main/index.js`, `out/main/daemon-utility.js`, `out/preload/index.cjs`, and `out/renderer/index.html` through Electron with `ENDURAGENT_ACCEPTANCE_HIDDEN=1` and `--workers=1`. Test 1 (`desktop-app.ts`) boots the real unpackaged main + daemon under `/tmp/enduragent-e2e-*` with `LANG=en_US.UTF-8` (skipping the language gate); test 2 (`desktop-fixture.ts`) uses scripted RPC under `/tmp/eap-*`. Failure artifacts live under `apps/desktop/test-results/e2e/`.
- `pnpm --filter @enduragent/desktop exec vitest run tests/windows-parity-scenarios.test.ts` fails because citation paths are repository-relative. Use `pnpm --filter @enduragent/desktop check:verification-catalog`.
- `shell.windows.second-launch`, `shell.windows.tray-residency`, `shell.windows.login-reboot`, and `shell.windows.power-events` remain `vm-only`. They require an installed Windows VM and real Start menu, process, Explorer tray, sign-in/reboot, or suspend/resume behavior.
- Do not treat deterministic Electron doubles or the Playwright development fixture as installed-Windows evidence.
