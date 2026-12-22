# Enduragent

Monorepo for the Enduragent desktop app, `cycling-coach` / `enduragent` CLIs, Telegram bot, coach engine, and Reference metrics.

## Irreducible rules (not enforceable by CI)

- Branch off latest `origin/main`; one PR = one concern = one squash commit; open PRs as draft.
- Require explicit operator approval in chat before merging any Version Packages, release, workflow, release-tooling, or umbrella (`epic/*`) PR (umbrella PRs merge with a merge commit, never squash).
- Never create GitHub issues (`gh issue create`), and never close a GitHub issue without explicit operator approval. Store local issues under `docs/issues/<NNN>-<kebab-slug>.md`.
- For desktop UI fixes, attach before (base) and after (head) hidden-window videos recorded against stubbed responses and synthetic data.
- Add a changeset (`pnpm exec changeset`) with plain-English `User-facing:` line(s) for athlete-visible changes; omit `User-facing:` for infra-only changes.
- Run `pnpm check` and focused tests (`vitest run`) before finishing. `pnpm check` fails only on build and type errors, here and in CI. Its other checks (lint, formatting, comments, trademarks, privacy, package layers, Reference boundaries, test determinism, UI tokens, TS-only rules and the rest) only print a `WARNING` line and still exit 0, so read the output and fix every warning your change caused.
- Write athlete-facing desktop strings by `guides/ui-copy-standard.md`: put optional detail in an ⓘ `InfoTooltip`, never in a paragraph above a button. `pnpm check:ui-copy` checks length and banned words.
