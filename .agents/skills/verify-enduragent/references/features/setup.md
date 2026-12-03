# Setup

## Sub-features

- Owned surfaces and source entry points: full-window Setup gate (`apps/desktop-renderer/src/app/SetupGate.tsx`) and first-launch language picker (`apps/desktop-renderer/src/ui/onboarding/LanguageGate.tsx`, gated by `apps/desktop-renderer/src/language.ts`), sharing `SetupPanel` (`apps/desktop-renderer/src/ui/onboarding/OnboardingWizard.tsx`, `AiRow.tsx`, `OpenRouterPanel.tsx`, `TrainingRow.tsx`, `TelegramRow.tsx`) with Settings (`apps/desktop-renderer/src/ui/settings/SettingsView.tsx`), backed by `apps/desktop/src/main/onboarding-ipc.ts`, `intervals-ipc.ts`, `openrouter-auth.ts`, and `chatgpt-auth.ts`.
- `settings.setup.inventory`: required full-window gate; citation `apps/desktop-renderer/tests/onboarding-setup-card.test.tsx`. Setup-first Settings projection; citation `apps/desktop-renderer/tests/settings-surface.test.tsx`.
- `settings.providers.lanes`, `settings.providers.chatgpt-sign-in`, `settings.providers.chatgpt-refusals`, and `settings.providers.claude-readiness`: four AI coach lanes (**Claude Code**, **ChatGPT subscription**, **OpenRouter** browser sign-in/code/key fallback, and **API key**) with the in-use coach on Settings Setup row 1; citations `apps/desktop-renderer/tests/onboarding-setup-card.test.tsx`, `apps/desktop-renderer/tests/onboarding-lanes.test.ts`, `apps/desktop-renderer/tests/openrouter-sign-in-panel.test.tsx`, `apps/desktop-renderer/tests/onboarding-chatgpt-lifecycle.test.tsx`, `apps/desktop-renderer/tests/onboarding-claude-cli-lane.test.tsx`, `apps/desktop-renderer/tests/settings-surface.test.tsx`, `apps/desktop/tests/openrouter-auth.test.ts`, and `apps/desktop/tests/chatgpt-auth.test.ts`.
- `training.setup.intervals-clipboard-connect`, `training.setup.intervals-verification`, `training.setup.intervals-delete-only`, and `training.setup.file-import-fallback`: Intervals.icu browser OAuth sign-in with zero secret fields (frozen manifest ID retains the historical name), verification/ownership checks, **Disconnect**, and local FIT/TCX/GPX ride import fallback; citations `apps/desktop-renderer/tests/onboarding-setup-card.test.tsx`, `apps/desktop-renderer/tests/intervals-sign-in.test.tsx`, `apps/desktop/tests/intervals-ipc.test.ts`, and `apps/desktop/tests/onboarding-ipc.test.ts`. The sign-in panel shows what Enduragent reads, writes and shares, with the privacy policy link, above **Sign in with Intervals.icu**; every **Sign in** and **Sign in again** entry point opens that panel. A stored pasted API key is retired: kept, never applied to the Coach, with a calm sign-in notice in Settings, the sync chip and Activity review; `apps/desktop/tests/e2e/intervals-api-terms.spec.ts` proves that, the sign-in replacing it, **Disconnect** revoking the sign-in, and the Retry-After wait after a 429.
- `settings.setup.readiness-gate`, `training.setup.readiness-sources`, and `training.setup.readiness-recovery`: two required readiness items (provider and durable training data) control `2 of 2 required ready`, gate completion, and recovery; citations `apps/desktop-renderer/tests/onboarding-setup-card.test.tsx`, `apps/desktop-renderer/tests/setup-readiness.test.tsx`, and `apps/desktop-renderer/tests/onboarding-completion.test.ts`.
- Setup-owned Playwright specs use `apps/desktop/tests/e2e/fixtures/first-run-desktop.ts`, `apps/desktop/tests/e2e/fixtures/chat-desktop.ts`, and `apps/desktop/tests/helpers/desktop-fixture.ts` to prove saved-ride readiness (`apps/desktop/tests/e2e/setup-saved-rides.spec.ts`), Intervals.icu saved-not-working attention/recovery (`apps/desktop/tests/e2e/setup-intervals-not-working.spec.ts`), single-sign-in locking (`apps/desktop/tests/e2e/setup-one-sign-in-at-a-time.spec.ts`), OpenRouter browser sign-in (`apps/desktop/tests/e2e/openrouter-sign-in.spec.ts`), and Advanced model picker layout (`apps/desktop/tests/e2e/model-picker.spec.ts`).

Fixture profile: `first-run` (deterministic placements: `gate` and `settings` from `apps/desktop-renderer/tests/onboarding-harness.tsx`). Supported executors: renderer and desktop `vitest`, macOS `cdp`, and `playwright`.

## How to get to it (user POV)

- On a first launch with no saved language and an unsupported OS/browser locale, **Choose your language** replaces the rest of the app; after that, launch Enduragent before Setup is complete (or when credential repair requires intervention) and the full-window Setup gate (**Get your coach running before you can chat**) replaces Main navigation.
- In the gate, choose what powers the coach (**Claude Code**, **ChatGPT subscription**, **OpenRouter**, or **API key**), connect **Intervals.icu** via **Sign in with Intervals.icu** (browser OAuth) or choose **Import ride files instead** (or drop FIT/TCX/GPX files), optionally set up Telegram, and once **2 of 2 required ready** shows, choose **Start coaching**.
- After Setup is complete, choose **Settings** in **Main navigation**; **Setup** is the first section, its first row shows the coach in use, and a connected Intervals.icu row offers **Disconnect**.
- From a Coach missing-credential recovery prompt in Settings, choose **Review setup** to focus the Setup section.

## Driving it with verify-enduragent

```bash
pnpm --filter @enduragent/desktop-renderer exec vitest run \
  tests/onboarding-setup-card.test.tsx tests/onboarding-lanes.test.ts tests/setup-readiness.test.tsx \
  tests/onboarding-completion.test.ts tests/settings-surface.test.tsx tests/intervals-sign-in.test.tsx \
  tests/openrouter-sign-in-panel.test.tsx tests/onboarding-chatgpt-lifecycle.test.tsx \
  tests/onboarding-claude-cli-lane.test.tsx tests/onboarding-telegram-row.test.tsx tests/onboarding-language-save.test.tsx
pnpm --filter @enduragent/desktop exec vitest run \
  tests/intervals-ipc.test.ts tests/openrouter-auth.test.ts tests/chatgpt-auth.test.ts tests/onboarding-ipc.test.ts
pnpm --filter @enduragent/desktop check:verification-catalog
```

After the skill's Prepare build and Doctor, run the macOS `first-run` CDP integration test and the core Setup Playwright specs:

```bash
pnpm --filter @enduragent/desktop exec vitest run tests/onboarding-first-run.integration.test.ts
ENDURAGENT_ACCEPTANCE_HIDDEN=1 pnpm --filter @enduragent/desktop test:e2e --workers=1 \
  tests/e2e/setup-saved-rides.spec.ts tests/e2e/setup-intervals-not-working.spec.ts \
  tests/e2e/setup-one-sign-in-at-a-time.spec.ts tests/e2e/openrouter-sign-in.spec.ts
```

For targeted edge cases, add the matching spec(s): `tests/e2e/model-picker.spec.ts`, `tests/e2e/intervals-api-terms.spec.ts`, `tests/e2e/intervals-offline-sign-in.spec.ts`, `tests/e2e/repro-onboarding-coach-switch-delete.spec.ts`, `tests/e2e/repro-onboarding-signin-outlives-window.spec.ts`, `tests/e2e/repro-onboarding-slow-check-after-delete.spec.ts`, or slow timeout/recovery specs (`tests/e2e/claude-check-timeout.spec.ts`, `tests/e2e/rejected-sign-in-shown-promptly.spec.ts`, `tests/e2e/credential-repair-retries-itself.spec.ts`, `tests/e2e/repro-onboarding-setup-unavailable-after-ready.spec.ts`).

Require the CDP fixture to prove `2 of 2 required ready`, enabled **Start coaching**, a persisted completion marker, gate removal, restored Main navigation, enabled Chat, and ready **Activity review** with a visible recent ride (`syncNeedsAttention: false`). Require Playwright to prove saved-ride drop readiness (`1 of 2` → `2 of 2 required ready`), Intervals.icu saved-not-working `attention` with focused **Retry saved keys**, single-sign-in control locking, and OpenRouter browser sign-in without leaked secrets. Require Settings Setup to render first with the in-use coach on row 1 and zero secret input on Intervals.icu.

## Gotchas

- Build missing renderer dependencies with `pnpm --filter '@enduragent/desktop-renderer^...' build` before renderer Vitest. Both the CDP fixture and Playwright require macOS, loopback on `127.0.0.1`, and the skill's full Prepare build + Doctor.
- **Choose your language** only opens when both saved language preference is null and `navigator.languages` is unsupported. Because macOS/isolated Electron fixtures expose a supported host locale (such as `en-US` / `LANG=en_US.UTF-8`), the language picker is renderer-covered with mocked unsupported locales and `verified-unreachable` on standard macOS CDP/Playwright profiles.
- Deterministic fixtures mock bridges and intercept OAuth callbacks (`ENDURAGENT_ACCEPTANCE_INTERVALS_AUTHORIZE_LOG` / `ENDURAGENT_ACCEPTANCE_OPENROUTER_AUTHORIZE_LOG`) with outbound HTTP blocked. Real Intervals.icu, OpenRouter, and ChatGPT connections use browser OAuth (OpenRouter also offers code/key fallback); Claude Code uses local CLI state; API-key lanes take a pasted key; optional Telegram uses a copied BotFather token; local ride fallback takes FIT, TCX, or GPX files.
- Slow recovery specs (`claude-check-timeout.spec.ts`, `rejected-sign-in-shown-promptly.spec.ts`, `credential-repair-retries-itself.spec.ts`, `repro-onboarding-setup-unavailable-after-ready.spec.ts`) intentionally wait through multi-second deadlines (10s–72s); run them only when changing those flows.
