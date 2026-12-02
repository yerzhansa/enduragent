# `@enduragent/ui` Token Substitution Allowlist

Claude Design HTML boards (`*.dc.html`) are sometimes authored with raw pixel sizes, corner radii, or hex values outside `@enduragent/ui`'s finite token set (`tokens.css`). In `apps/desktop-renderer`, `tests/class-string-guard.test.ts` rejects arbitrary Tailwind values (`text-[11px]`, `rounded-[4px]`, etc.), so the desktop build snaps board values to the nearest design-system token.

`scripts/parity-classify.ts` (used by `scripts/audit-parity.ts`) classifies these known mappings as `INTENTIONAL_TOKEN` instead of `DRIFT`:

| Category | Claude Design board value | Live app (`@enduragent/ui` token) | Reason |
|---|---|---|---|
| **Type scale** | `11px` / `15px` | `12px` / `16px` (`text-xs`) | Smallest token is `--font-size-xs: 12px` |
| **Type scale** | `13px` / `18px` | `14px` / `20px` (`text-sm`) | Body UI token is `--font-size-sm: 14px` |
| **Type scale** | `15px` | `16px` (`text-base`) | Prose token is `--font-size-prose: 16px` |
| **Type scale** | `17px` or `18px` | `16px` (`text-base`) or `20px` (`text-lg`), only while the live line height stays within `2px` of the board's (for example `17px/26px` → `16px/24px` or `20px/28px`) | No `17` or `18 px` token; a size swap that also grows or shrinks the line height by more than `2px` (such as `20px/32.5px` from `text-lg leading-relaxed`) is `DRIFT` |
| **Border radius** | `2px` or `4px` | `3px` (`rounded-chip`) | `--r-chip: 3px` |
| **Border radius** | `5px` or `7px` | `6px` (`rounded-ctl`) | `--r-ctl: 6px` |
| **Border radius** | `8px` or `10px` | `6px` (`rounded-ctl`) or `12px` (`rounded-card`) | Finite radii (`3 / 6 / 12 / 9999 px`) |
| **Font weight** | `±100` step (e.g. `500` vs `600`) | `@enduragent/ui` weight token (`400 / 500 / 600`) | Guarded to regular/medium/semibold |
| **Amber text** | `#8f5d12` | `#b4761e` (`--warn`) | `@enduragent/ui` 0.3.0 has no `--warn-ink` token yet (still reported in WCAG contrast scan when `< 4.5:1`) |
| **`color-mix` rounding** | `#f9fafc` / `#131a26` / `#ecf0f4` | `≤ 6` RGB Euclidean distance | `color-mix(in srgb, ...)` rounds by 1–2 channels vs static hex |

## Updating the allowlist

- Never suppress a WCAG AA contrast failure (`< 4.5:1` normal text, `< 3.0:1` large text) via the token allowlist; contrast alerts are always reported separately.
- Line height has no token swap: a line height more than `2px` from the board's is always `DRIFT`.
- Only add a new mapping to `scripts/parity-classify.ts`, its test `scripts/parity-classify.test.ts`, and this table when `@enduragent/ui/dist/tokens.css` or `apps/desktop-renderer/tests/class-string-guard.test.ts` enforces it across the app.
