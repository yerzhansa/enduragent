# UI copy standard

Desktop UI strings are short, plain cycling English. `pnpm check:ui-copy` enforces the measurable parts of these rules on `packages/i18n/catalogs/en.json`, and root `pnpm check` runs it in CI.

## Scope

The check covers the namespaces that hold the desktop app's own text: `activity`, `archive`, `chat`, `coachChat`, `common`, `desktop`, `feedback`, `freeCoach`, `language`, `plan`, `settings`, `setup`, `shell`, `sidebar`, and `training`. The terminal app (`cli`), the Telegram bot (`telegram`), and workout outcomes (`workouts`) are outside it. So are coach messages (`coach`), which the desktop Chat also shows: the coach's refusals, history, and fallback text run longer and are left to the coach's own copy. The namespace list lives in `DESKTOP_NAMESPACES` in `tools/check-ui-copy.ts`.

## Rules

1. **One short sentence.** Helper and description copy is one sentence of at most 18 words.
2. **Two sentences at most.** Use a second sentence only for a destructive or safety-critical confirmation, such as deleting a credential or a failed write to intervals.icu. No string is longer than 160 characters.
3. **Optional detail goes in an ⓘ tooltip.** Mechanics and edge cases go behind an `InfoTooltip` next to the title they explain. Never put them in a paragraph above a button. The tooltip text follows rules 1 and 2 too.
4. **No engineering words.** Say what the athlete sees.

| Do not write | Write |
| --- | --- |
| Change Set | calendar changes |
| reconciled | checked |
| applied locally | saved |
| daemon | the app |
| rolling two-week window | the next two weeks |
| Supporting Event | other race (the Calendar labels its role: Important or Training) |
| Plan Workout | planned workout |

`pnpm check:ui-copy` fails on more than two sentences, more than 160 characters, a sentence over 18 words, or a word from the table. A `{{placeholder}}` counts as one word. The check flags "Plan workout" and "Plan Workout", and "plan workout" after a word like "the" or "this". It also flags "Plan workouts" at the start of a sentence, so write "Let the coach plan workouts" instead.

## Example

Before, on the **Replace Plan** card in Plan details:

> Builds a new Plan with the coach. What changes on intervals.icu comes to you as one Change Set before anything is written. After you approve, the old Plan's workouts from tomorrow on are removed and checked first, then the new Plan's first two weeks go out.

After:

> Build a new Plan with the coach, then approve its calendar changes. ⓘ

The ⓘ tooltip holds the order of the calendar changes:

> After you approve, the old Plan's workouts from tomorrow on come off first. Then the new Plan's first two weeks go on.

## Info tooltips

Use `InfoTooltip` from `@enduragent/ui`. Give it a `label` that names the topic for screen readers, such as "How replacing a Plan works", and put the text in its children. Store the label and the text as two catalog keys that end in `InfoLabel` and `Info`. Hover and keyboard focus show it, a click or Enter keeps it open, and Escape closes only the tooltip.

## Allowlist

`ALLOWLIST` in `tools/check-ui-copy.ts` exempts single keys. Only three kinds of text qualify: legal text, medical text, and the intervals.icu disclosure shown before sign-in. Each entry names its category and the reason. The check fails when an allowlisted key no longer exists or already passes every rule.

## Changing copy

1. Write the new English for every key in one JSON file, with `null` for a key to delete: `{ "en": { "plan.calendar.details.replaceBody": "…" } }`.
2. Add a translation for each of the 16 other catalogs to the same file, with the plural forms each language needs.
3. Run `pnpm exec tsx tools/write-catalog-entries.ts <file>`. It writes all 17 catalogs and their `.meta.json` source hashes.
4. Run `pnpm check:ui-copy`, `pnpm check:catalogs`, and `pnpm i18n:check`.
