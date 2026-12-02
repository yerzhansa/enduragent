---
name: verify-design-parity
description: Audit desktop UI parity against Claude Design HTML boards (*.dc.html) with computed CSS diffs, WCAG AA contrast checks, and a side-by-side PNG HTML gallery. Use after building or changing any athlete-visible desktop UI from a Claude Design, before reporting design-vs-build differences, or when checking paddings, margins, colors, font sizes, border radii, or contrast against design boards.
---

# Verify Design Parity

Compare Claude Design HTML boards (`*.dc.html`) against the running hidden Electron desktop app across computed CSS geometry/colors, WCAG AA text contrast, horizontal overflow, and side-by-side screenshots.

## Rules

- Run the Electron app hidden (`ENDURAGENT_ACCEPTANCE_HIDDEN=1`). Use synthetic data only.
- Put scratch captures, temporary audit specs, and generated HTML galleries outside tracked repo paths (or remove temporary specs before committing).
- Treat intentional `@enduragent/ui` token substitutions enforced by `class-string-guard.test.ts` as `INTENTIONAL_TOKEN`, not bugs. Read [`references/token-allowlist.md`](references/token-allowlist.md) when classifying mismatches or updating the allowlist.
- A type token swap is never a reason for a larger line height: a line height more than 2 px from the board's is `DRIFT`. After changing `scripts/parity-classify.ts`, run `pnpm exec vitest run .agents/skills/verify-design-parity/scripts/parity-classify.test.ts`.

## Workflow

### 1. Render Claude Design boards and sample design CSS

From the repository root (Node 24+):

```bash
node .agents/skills/verify-design-parity/scripts/render-boards.ts \
  --design-dir <path/to/design-source> \
  --out <path/to/audit-out> \
  [--boards A-cal-saved.dc.html,A-rev-plan.dc.html] \
  [--selectors <custom-design-selectors.json>]
```

This unwraps `<helmet>` styles, reads board dimensions from `canvas.json` when present, renders 2x PNGs into `<out>/boards/`, and writes `<out>/design-metrics.json`. Chrome/Chromium is resolved from `CHROME_PATH`, standard macOS/Linux Chrome paths, or Playwright's installed Chromium.

### 2. Capture live Electron states and computed CSS

Boot the built desktop app hidden (`ENDURAGENT_ACCEPTANCE_HIDDEN=1`) in Playwright at matching viewports (for example `1280x860` light and dark, plus `760x860` narrow). Import `sampleLiveDocument` from `.agents/skills/verify-design-parity/scripts/dom-sampler.ts`:

```ts
import { sampleLiveDocument } from "../../../../.agents/skills/verify-design-parity/scripts/dom-sampler.ts";

await page.screenshot({ path: `${outDir}/live/A9-rev-plan-light.png` });
collected["A9-rev-plan-light"] = await page.evaluate(sampleLiveDocument, customOverrides);
```

Write the collected object to `<out>/live-metrics.json`. Pass `customOverrides` (a `Record<string, string>` of role name to CSS selector) whenever a new screen introduces roles outside `DEFAULT_LIVE_SELECTORS`. Remove any temporary spec file after capture.

### 3. Diff CSS, check WCAG AA contrast, and build the side-by-side gallery

Create a small JSON pair map (`pairs.json`) linking each board to its live state key (and optional later-board override such as `G12` superseding `A9`):

```json
[
  {
    "id": "A9",
    "label": "A9/G12 Activity review (light)",
    "designBoard": "A-rev-plan.dc.html",
    "overrideBoard": "G12-activity-review-4c.dc.html",
    "liveKey": "A9-rev-plan-light",
    "livePng": "A9-rev-plan-light.png"
  }
]
```

Run the parity diff and gallery builder:

```bash
node .agents/skills/verify-design-parity/scripts/audit-parity.ts \
  --design-metrics <out>/design-metrics.json \
  --live-metrics <out>/live-metrics.json \
  --map <out>/pairs.json \
  --boards-dir <out>/boards \
  --live-dir <out>/live \
  --out-dir <out> \
  [--fail-on-drift] [--fail-on-contrast]
```

Outputs:
- `<out>/audit-diff.json` — every compared property classified as `MATCH`, `INTENTIONAL_TOKEN`, or `DRIFT`, plus WCAG AA contrast failures (`< 4.5:1` normal, `< 3.0:1` large text) and horizontal overflow flags.
- `<out>/design-parity-audit.html` — interactive side-by-side review page with filterable CSS diff table, contrast alerts, and full-resolution board-vs-live PNG pairs.

### 4. Inspect visually and report

CSS numbers catch token, spacing, and contrast bugs; visual review catches hierarchy, clipping, truncation, and alignment.

1. Open and visually inspect every live PNG that has `DRIFT` rows, WCAG contrast alerts, or narrow-viewport (`760px`) captures alongside its rendered `.dc.html` PNG.
2. Separate genuine visual/layout differences from container-nesting artifacts (such as padding placed on an inner wrapper rather than the outer `<aside>`).
3. Report:
   - Total property checks (`MATCH` / `INTENTIONAL_TOKEN` / `DRIFT`), WCAG AA contrast alerts, and overflow checks.
   - Every genuine visual or CSS difference with its reason or follow-up decision.
   - Clickable path to `<out>/design-parity-audit.html`.

## Done check

The audit is complete only when:
- `<out>/design-metrics.json`, `<out>/live-metrics.json`, `<out>/audit-diff.json`, and `<out>/design-parity-audit.html` exist from the current build;
- every flagged `DRIFT`, contrast alert, and narrow-width shot has been visually inspected and accounted for;
- no temporary spec file or lingering Electron process remains in the workspace.
