# Settings connections

## Sub-features

- Owned surface and source entry points: **Settings** in Main navigation (`activeView: "settings"` in `apps/desktop-renderer/src/app/views.ts`), rendering `apps/desktop-renderer/src/ui/settings/SettingsView.tsx` in order: **Setup** (`OnboardingWizard.tsx` / `AiRow.tsx` / `OpenRouterPanel.tsx` / `TrainingRow.tsx` / `CredentialsSection.tsx`), **Channels** (`TelegramSection.tsx`), **Coach** (`CoachSection.tsx`), conditional Strava hidden-activities card (`TrainingRestrictionCard.tsx`), **Calendar**, **Conversation & time** (`Timezone` only), **Spending**, **Preferences** + **Palette**, and **Application** + **Danger**. There is no visible **Training account** form, standalone Credentials section, or Injury status row.
- Coach and training scenario-map rows: `settings.providers.coach-route`, `settings.providers.credential-management`, `settings.providers.windows-codex-recovery`, `settings.intervals.connect`, `settings.intervals.delete-only`, and `settings.training-account.identity`.
- Telegram scenario-map rows: `settings.telegram.delete-only`, `telegram.setup.clipboard-connect`, `telegram.setup.refusal-recovery`, `telegram.connection.delete-only`, `telegram.pairing.webhook-removal`, `telegram.pairing.primary-user`, `telegram.allowed-senders.management`, and `telegram.lifecycle.turn-off-on`.
- Supported executors: renderer `vitest` for Settings UI/controllers, desktop `vitest` for Telegram lifecycle execution (`apps/desktop/tests/telegram-control.test.ts`, `apps/desktop/tests/desktop-telegram-release-chain.integration.test.ts`) and frozen scenario-map validation, and `playwright` for hidden Training account, Telegram Connect disclosure, OpenRouter sign-in, Intervals.icu Settings states, retired-model notices, and model-picker layout.

## How to get to it (user POV)

- Complete Setup, then choose **Settings** in **Main navigation**. Use [`setup.md`](setup.md) for the full-window gate, readiness, local ride-file import, and completion behavior.
- In **Setup**, row 1 shows the coach in use (**Claude Code**, **ChatGPT subscription**, **OpenRouter**, or **API key**) with **Change** and confirmation-gated **Delete** for credential-backed AI rows plus additional saved-not-active credential rows. Row 2 (**Intervals.icu**) connects via browser OAuth (**Connect** → **Sign in with Intervals.icu**, no secret field), shows **Disconnect** when connected (revoking OAuth access on Intervals.icu and removing local sign-in), offers **Retry saved keys** when saved-not-working, and offers **Sign in again** when rejected.
- In **Channels**, the **Telegram** card opens clipboard BotFather setup only after **Connect** (**Paste token from clipboard**), can remove a webhook if requested, pair the primary user, manage **Advanced · allowed users**, turn the connection off or on, or delete it locally after confirmation.
- In **Coach**, changing **Provider** or **Model** auto-saves immediately (there is no **Save coach route** button or **Endpoint** row); **Other model…** saves on blur or Enter, retired models show `<model> (no longer listed)` with one-click switch when a replacement exists, and missing-credential recovery offers **Review setup**. There is no **Training account** or **Athlete ID** field. When sync drops Strava activities, a restriction card appears directly under **Coach**.

## Driving it with verify-enduragent

```bash
pnpm --filter @enduragent/desktop-renderer exec vitest run \
  tests/settings-surface.test.tsx tests/credential-settings.test.ts tests/athlete-settings.test.ts \
  tests/provider-model-settings.test.ts tests/intervals-sign-in.test.tsx tests/openrouter-sign-in-panel.test.tsx \
  tests/telegram-settings.test.ts tests/telegram-settings-surface.test.tsx tests/onboarding-setup-card.test.tsx
pnpm --filter @enduragent/desktop exec vitest run \
  tests/telegram-control.test.ts tests/desktop-telegram-release-chain.integration.test.ts
pnpm --filter @enduragent/desktop check:verification-catalog
```

After the skill's Prepare build and Doctor, run the hidden Settings connections Playwright specs (or scope to the affected spec(s)):

```bash
ENDURAGENT_ACCEPTANCE_HIDDEN=1 pnpm --filter @enduragent/desktop test:e2e --workers=1 \
  tests/e2e/settings-training-account.spec.ts tests/e2e/telegram-disclosure.spec.ts \
  tests/e2e/openrouter-sign-in.spec.ts tests/e2e/setup-intervals-not-working.spec.ts \
  tests/e2e/retired-model-notice.spec.ts tests/e2e/model-picker.spec.ts
```

Add targeted regression specs when touching credential repair, Coach/Setup sync, or ChatGPT reauth: `tests/e2e/credential-repair-retries-itself.spec.ts`, `tests/e2e/repro-llm-picker-coach-switch-setup-row-stale.spec.ts`, `tests/e2e/repro-llm-picker-review-setup-coach-loading.spec.ts`, `tests/e2e/repro-llm-picker-chatgpt-reauth-connected.spec.ts`, `tests/e2e/repro-llm-picker-reset-uncertain-storage.spec.ts`, `tests/e2e/settings-update-progress.spec.ts`, and `tests/e2e/keep-language-during-refresh.spec.ts`.

Require the renderer run to show Setup first with the in-use coach on Setup row 1, auto-save Coach provider/model/custom-model routes and handle retired models + **Review setup**, distinguish active and saved-not-in-use credentials, confirmation-gate provider/Telegram **Delete** and Intervals.icu **Disconnect** (including OAuth revoke fallback and legacy API-key copy), keep the Training account form hidden, keep secrets out of rendered fields, and expose truthful Telegram setup, pairing, allowed-user, recovery, and deletion states. Require desktop Vitest to execute paired Telegram turn-off/on lifecycle behavior and `check:verification-catalog` to validate the frozen manifests and citations.

Require Playwright to keep **Training account**, **Athlete ID**, **Save athlete ID**, and hidden Conversation technical controls absent across light/dark and two widths; open Telegram clipboard setup only after **Connect** and collapse it on Settings reentry; complete OpenRouter browser sign-in and Settings **Sign in again** without leaked secrets; surface Intervals.icu saved-not-working **Retry saved keys** in Settings; and verify retired-model switching and unclipped model pickers.

## Gotchas

- Renderer tests use isolated state and mocked bridges; Playwright specs use scripted RPC and local loopback OAuth fakes with outbound HTTP blocked. They do not exercise live Intervals.icu/OpenRouter/Telegram networks, real BotFather, OS clipboard, OS secure storage, or the Telegram daemon.
- Listed renderer tests do not click Telegram **Turn off** / **Turn on**; that lifecycle behavior is executed by desktop Vitest (`telegram-control.test.ts`, `desktop-telegram-release-chain.integration.test.ts`), while `check:verification-catalog` only validates manifest/citation structure.
- Real **Intervals.icu** uses browser OAuth sign-in (not clipboard copy) and **Disconnect** revokes access on Intervals.icu when reachable (with fallback guidance for `Settings → Apps`, or local-only wording for legacy API keys), retaining synced rides and past chats locally. Real **Telegram** requires a BotFather token copied to the OS clipboard and local **Delete** leaves the bot/chat in Telegram. Real **Coach** lanes use browser sign-in (ChatGPT or OpenRouter, with credits required on OpenRouter), Claude Code CLI state, or a provider API key, and local **Delete** leaves provider accounts and keys on the provider.
- `settings.windows.credential-wording`, `telegram.windows.setup-copy-storage`, `telegram.windows.packaged-connectivity`, and `telegram.windows.packaged-lifecycle` are `vm-only` and require an installed Windows VM plus manual credential, clipboard, network, and lifecycle checks.
