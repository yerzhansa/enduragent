---
"@enduragent/i18n": patch
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
---

User-facing: Helper text across the desktop app is now one short, plain sentence. Extra detail, such as what happens when you replace or end a Plan, sits behind an ⓘ button you can hover, click, or reach with the keyboard.

User-facing: The Telegram color palette in Settings is now called Sky Blue. Its colors and your choice stay the same.

Rewrites 86 desktop strings and adds 8 ⓘ strings in all 17 catalogs, and moves to `@enduragent/ui` 0.4.0, whose `InfoTooltip` replaces the onboarding-only `InfoTip`. `pnpm check:ui-copy` now runs in `pnpm check` and fails a desktop string with more than two sentences, more than 160 characters, a sentence over 18 words, or an engineering word such as "Change Set". The rules are in `guides/ui-copy-standard.md`.
