import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import type {
  ContrastFinding,
  DesignBoardSample,
  LiveScreenSample,
  RoleMetrics,
} from "./dom-sampler.ts";

interface PairSpec {
  readonly id: string;
  readonly label: string;
  readonly designBoard: string;
  readonly overrideBoard?: string;
  readonly liveKey?: string;
  readonly livePng?: string;
  readonly extraLivePngs?: readonly string[];
}

type DiffStatus = "MATCH" | "INTENTIONAL_TOKEN" | "DRIFT";

interface PropertyDiff {
  readonly board: string;
  readonly boardLabel: string;
  readonly role: string;
  readonly prop: string;
  readonly designVal: string | null;
  readonly liveVal: string | null;
  readonly status: DiffStatus;
  readonly note: string;
}

interface ScopedContrastFinding extends ContrastFinding {
  readonly board: string;
  readonly label: string;
}

interface CliArgs {
  readonly designMetricsPath: string;
  readonly liveMetricsPath: string;
  readonly mapPath: string;
  readonly boardsDir: string;
  readonly liveDir: string;
  readonly outDir: string;
  readonly failOnDrift: boolean;
  readonly failOnContrast: boolean;
}

const COMPARED_PROPS = [
  "fontSize",
  "lineHeight",
  "fontWeight",
  "padding",
  "margin",
  "borderRadius",
  "color",
  "backgroundColor",
] as const;

type ComparedProp = (typeof COMPARED_PROPS)[number];

const EFFECTIVE_BG_ROLES = new Set(["dayHeader", "weekLabelCell", "plannedDoneTh", "rideListPane"]);

function usage(): never {
  console.error(
    "Usage: node .agents/skills/verify-design-parity/scripts/audit-parity.ts \\\n" +
      "  --design-metrics <design-metrics.json> --live-metrics <live-metrics.json> \\\n" +
      "  --map <pairs.json> --boards-dir <boards/> --live-dir <live/> --out-dir <out/> \\\n" +
      "  [--fail-on-drift] [--fail-on-contrast]",
  );
  process.exit(2);
}

function parseArgs(argv: readonly string[]): CliArgs {
  let designMetricsPath = "";
  let liveMetricsPath = "";
  let mapPath = "";
  let boardsDir = "";
  let liveDir = "";
  let outDir = "";
  let failOnDrift = false;
  let failOnContrast = false;

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--help" || flag === "-h") usage();
    if (flag === "--fail-on-drift") {
      failOnDrift = true;
      continue;
    }
    if (flag === "--fail-on-contrast") {
      failOnContrast = true;
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      console.error(`Missing value for ${flag ?? "(unknown)"}`);
      usage();
    }
    if (flag === "--design-metrics") {
      designMetricsPath = path.resolve(next);
      i += 1;
    } else if (flag === "--live-metrics") {
      liveMetricsPath = path.resolve(next);
      i += 1;
    } else if (flag === "--map") {
      mapPath = path.resolve(next);
      i += 1;
    } else if (flag === "--boards-dir") {
      boardsDir = path.resolve(next);
      i += 1;
    } else if (flag === "--live-dir") {
      liveDir = path.resolve(next);
      i += 1;
    } else if (flag === "--out-dir") {
      outDir = path.resolve(next);
      i += 1;
    } else {
      console.error(`Unknown argument: ${flag}`);
      usage();
    }
  }

  if (!designMetricsPath || !liveMetricsPath || !mapPath || !boardsDir || !liveDir || !outDir) {
    usage();
  }
  return {
    designMetricsPath,
    liveMetricsPath,
    mapPath,
    boardsDir,
    liveDir,
    outDir,
    failOnDrift,
    failOnContrast,
  };
}

function parsePxList(value: string | null): number[] {
  return String(value ?? "")
    .split(/\s+/u)
    .map((part) => Number.parseFloat(part))
    .filter((num) => !Number.isNaN(num));
}

function hexDist(a: string | null, b: string | null): number {
  if (!a || !b || !a.startsWith("#") || !b.startsWith("#") || a.length !== 7 || b.length !== 7) {
    return a === b ? 0 : 999;
  }
  const dr = Number.parseInt(a.slice(1, 3), 16) - Number.parseInt(b.slice(1, 3), 16);
  const dg = Number.parseInt(a.slice(3, 5), 16) - Number.parseInt(b.slice(3, 5), 16);
  const db = Number.parseInt(a.slice(5, 7), 16) - Number.parseInt(b.slice(5, 7), 16);
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function classifyProp(
  prop: ComparedProp,
  dVal: string | null,
  lVal: string | null,
): { readonly status: DiffStatus; readonly note: string } {
  if (dVal === lVal) return { status: "MATCH", note: "" };

  if (prop === "fontSize") {
    const d = Number.parseFloat(dVal ?? "");
    const l = Number.parseFloat(lVal ?? "");
    if (!Number.isNaN(d) && !Number.isNaN(l) && Math.abs(d - l) <= 0.5) {
      return { status: "MATCH", note: "" };
    }
    const tokenMaps: readonly (readonly [number, number])[] = [
      [11, 12],
      [13, 14],
      [15, 16],
      [17, 20],
      [18, 20],
    ];
    if (tokenMaps.some(([from, to]) => d === from && l === to)) {
      return { status: "INTENTIONAL_TOKEN", note: "@enduragent/ui type scale (12/14/16/20/24px)" };
    }
    return { status: "DRIFT", note: `font-size ${dVal} -> ${lVal}` };
  }

  if (prop === "lineHeight") {
    const d = Number.parseFloat(dVal ?? "");
    const l = Number.parseFloat(lVal ?? "");
    if (!Number.isNaN(d) && !Number.isNaN(l) && Math.abs(d - l) <= 2) {
      return { status: "MATCH", note: "" };
    }
    if (
      (d === 15 && l === 16) ||
      (d === 18 && l === 20) ||
      (d === 26 && (l === 28 || l === 32.5))
    ) {
      return { status: "INTENTIONAL_TOKEN", note: "@enduragent/ui line-height scale" };
    }
    return { status: "DRIFT", note: `line-height ${dVal} -> ${lVal}` };
  }

  if (prop === "borderRadius") {
    const d = Number.parseFloat(dVal ?? "");
    const l = Number.parseFloat(lVal ?? "");
    if (!Number.isNaN(d) && !Number.isNaN(l) && Math.abs(d - l) <= 1) {
      return { status: "MATCH", note: "" };
    }
    if (
      ((d === 2 || d === 4) && l === 3) ||
      ((d === 5 || d === 7 || d === 8 || d === 10) && (l === 6 || l === 12))
    ) {
      return { status: "INTENTIONAL_TOKEN", note: "@enduragent/ui radii (3/6/12px)" };
    }
    return { status: "DRIFT", note: `radius ${dVal} -> ${lVal}` };
  }

  if (prop === "padding" || prop === "margin") {
    const da = parsePxList(dVal);
    const la = parsePxList(lVal);
    if (da.length === la.length && da.every((v, i) => Math.abs(v - (la[i] ?? 0)) <= 2)) {
      return { status: "MATCH", note: "" };
    }
    return { status: "DRIFT", note: `${prop} ${dVal} -> ${lVal}` };
  }

  if (prop === "color" || prop === "backgroundColor") {
    if (hexDist(dVal, lVal) <= 6) {
      return { status: "MATCH", note: dVal === lVal ? "" : "color-mix rounding (<=6 RGB)" };
    }
    if (dVal === "#8f5d12" && lVal === "#b4761e") {
      return {
        status: "INTENTIONAL_TOKEN",
        note: "known #8f5d12 -> --warn (#b4761e, pending --warn-ink)",
      };
    }
    return { status: "DRIFT", note: `${prop} ${dVal} -> ${lVal}` };
  }

  if (prop === "fontWeight") {
    if (Math.abs(Number(dVal) - Number(lVal)) <= 100) {
      return { status: "INTENTIONAL_TOKEN", note: `weight ${dVal} -> ${lVal}` };
    }
    return { status: "DRIFT", note: `weight ${dVal} -> ${lVal}` };
  }

  return { status: "DRIFT", note: `${dVal} -> ${lVal}` };
}

function propValue(role: string, metrics: RoleMetrics, prop: ComparedProp): string | null {
  if (prop === "backgroundColor" && EFFECTIVE_BG_ROLES.has(role)) {
    return metrics.backgroundColor === "transparent"
      ? (metrics.effectiveBg ?? "transparent")
      : metrics.backgroundColor;
  }
  return metrics[prop];
}

function escapeHtml(value: string | null | undefined): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderSwatch(value: string | null): string {
  if (value && /^#[0-9a-f]{6}$/iu.test(value)) {
    return `<span class="sw" style="background:${value}"></span><code>${escapeHtml(value)}</code>`;
  }
  return `<code>${escapeHtml(value)}</code>`;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const design = JSON.parse(fs.readFileSync(args.designMetricsPath, "utf8")) as Record<
    string,
    DesignBoardSample
  >;
  const live = JSON.parse(fs.readFileSync(args.liveMetricsPath, "utf8")) as Record<
    string,
    LiveScreenSample
  >;
  const pairs = JSON.parse(fs.readFileSync(args.mapPath, "utf8")) as readonly PairSpec[];

  const diffs: PropertyDiff[] = [];
  const counts: Record<DiffStatus, number> = { MATCH: 0, INTENTIONAL_TOKEN: 0, DRIFT: 0 };
  const contrastFindings: ScopedContrastFinding[] = [];
  const overflowStates: string[] = [];

  const seenLiveKeys = new Set<string>();

  for (const pair of pairs) {
    const dBoard = design[pair.designBoard];
    const dOverride = pair.overrideBoard ? design[pair.overrideBoard] : undefined;
    const lState = pair.liveKey ? live[pair.liveKey] : undefined;
    if (!dBoard || !lState || !pair.liveKey) continue;

    seenLiveKeys.add(pair.liveKey);
    if (lState.docOverflowX) overflowStates.push(`${pair.id} (${pair.liveKey})`);
    for (const lc of lState.lowContrast) {
      contrastFindings.push({ board: pair.id, label: pair.label, ...lc });
    }

    for (const role of Object.keys(lState.roles)) {
      const dm = dOverride?.roles[role] ?? dBoard.roles[role];
      const lm = lState.roles[role];
      if (!dm || !lm) continue;
      for (const prop of COMPARED_PROPS) {
        const dv = propValue(role, dm, prop);
        const lv = propValue(role, lm, prop);
        const classified = classifyProp(prop, dv, lv);
        counts[classified.status] += 1;
        diffs.push({
          board: pair.id,
          boardLabel: pair.label,
          role,
          prop,
          designVal: dv,
          liveVal: lv,
          status: classified.status,
          note: classified.note,
        });
      }
    }
  }

  for (const [key, state] of Object.entries(live)) {
    if (seenLiveKeys.has(key)) continue;
    if (state.docOverflowX) overflowStates.push(key);
    for (const lc of state.lowContrast) {
      contrastFindings.push({ board: key, label: key, ...lc });
    }
  }

  fs.mkdirSync(args.outDir, { recursive: true });
  const outJson = path.join(args.outDir, "audit-diff.json");
  fs.writeFileSync(
    outJson,
    `${JSON.stringify({ counts, overflowStates, diffs, contrastFindings }, null, 2)}\n`,
  );

  const driftRows = diffs.filter((d) => d.status === "DRIFT");
  const tokenRows = diffs.filter((d) => d.status === "INTENTIONAL_TOKEN");

  const galleryHtml = pairs
    .map((pair) => {
      const dBoard = design[pair.designBoard];
      if (!dBoard) return "";
      const dPngPath = path.join(args.boardsDir, dBoard.png);
      const dUrl = pathToFileURL(dPngPath).href;
      const rightItems: { label: string; url: string }[] = [];
      if (pair.livePng) {
        const p = path.isAbsolute(pair.livePng)
          ? pair.livePng
          : path.join(args.liveDir, pair.livePng);
        if (fs.existsSync(p)) {
          rightItems.push({ label: path.basename(p), url: pathToFileURL(p).href });
        }
      }
      for (const extra of pair.extraLivePngs ?? []) {
        const p = path.isAbsolute(extra) ? extra : path.join(args.liveDir, extra);
        if (fs.existsSync(p)) {
          rightItems.push({ label: path.basename(p), url: pathToFileURL(p).href });
        }
      }
      const rightHtml =
        rightItems.length > 0
          ? rightItems
              .map(
                (item) =>
                  `<div class="shot"><div class="cap">${escapeHtml(item.label)}</div><a href="${escapeHtml(item.url)}" target="_blank"><img loading="lazy" src="${escapeHtml(item.url)}" /></a></div>`,
              )
              .join("")
          : `<div class="empty">No live screenshot mapped</div>`;

      return `<section class="pair">
        <h3>${escapeHtml(pair.label)} <small>(${escapeHtml(pair.designBoard)})</small></h3>
        <div class="cols">
          <div class="shot"><div class="cap">Claude Design (${dBoard.w}x${dBoard.h})</div><a href="${escapeHtml(dUrl)}" target="_blank"><img loading="lazy" src="${escapeHtml(dUrl)}" /></a></div>
          <div class="right">${rightHtml}</div>
        </div>
      </section>`;
    })
    .join("\n");

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Design Parity Audit — Claude Design vs Live Electron App</title>
<style>
  body { font: 14px/1.5 Inter, -apple-system, system-ui, sans-serif; margin: 0; background: #f2f5f8; color: #16202b; }
  header { background: #fff; border-bottom: 1px solid #dfe5eb; padding: 18px 28px; position: sticky; top: 0; z-index: 10; }
  h1 { margin: 0 0 6px; font-size: 18px; }
  .meta { color: #57636e; font-size: 12px; }
  main { max-width: 1440px; margin: 0 auto; padding: 20px 28px 60px; }
  .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 24px; }
  .kpi { background: #fff; border: 1px solid #dfe5eb; border-radius: 12px; padding: 14px 16px; }
  .kpi b { display: block; font-size: 24px; margin-top: 2px; }
  .kpi.drift b { color: #b03d38; }
  .kpi.tok b { color: #b4761e; }
  .kpi.ok b { color: #3d7a4f; }
  .tabs { display: flex; gap: 8px; margin-bottom: 12px; }
  .tabs button { padding: 6px 12px; border-radius: 6px; border: 1px solid #cfd8e3; background: #fff; cursor: pointer; font: 500 13px/18px inherit; }
  .tabs button.on { background: #38658e; color: #fff; border-color: #38658e; }
  table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 12px; overflow: hidden; border: 1px solid #dfe5eb; margin-bottom: 28px; font-size: 13px; }
  th, td { padding: 8px 10px; border-top: 1px solid #dfe5eb; text-align: left; }
  thead th { background: #f9fafc; border-top: 0; color: #57636e; font-weight: 600; font-size: 12px; }
  .sw { display: inline-block; width: 12px; height: 12px; border-radius: 3px; border: 1px solid rgba(0,0,0,.2); vertical-align: middle; margin-right: 5px; }
  .badge { display: inline-block; padding: 2px 7px; border-radius: 4px; font-size: 11px; font-weight: 600; }
  .b-MATCH { background: #e6f4ea; color: #2b6b3e; }
  .b-INTENTIONAL_TOKEN { background: #fef3dc; color: #8f5d12; }
  .b-DRIFT { background: #fdecea; color: #b03d38; }
  .pair { background: #fff; border: 1px solid #dfe5eb; border-radius: 12px; padding: 16px; margin-bottom: 18px; }
  .pair h3 { margin: 0 0 10px; font-size: 15px; }
  .pair h3 small { color: #57636e; font-weight: 400; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; align-items: start; }
  .shot { border: 1px solid #dfe5eb; border-radius: 8px; overflow: hidden; background: #f9fafc; margin-bottom: 10px; }
  .cap { padding: 6px 10px; font-size: 12px; color: #57636e; border-bottom: 1px solid #dfe5eb; font-weight: 500; }
  .shot img { display: block; width: 100%; height: auto; }
  .empty { padding: 24px; color: #57636e; text-align: center; border: 1px dashed #cfd8e3; border-radius: 8px; }
</style>
</head>
<body>
<header>
  <h1>Claude Design vs Live Electron App — CSS &amp; Visual Parity Audit</h1>
  <div class="meta">Generated ${new Date().toISOString()} · Horizontal overflow states: ${overflowStates.length}</div>
</header>
<main>
  <div class="kpis">
    <div class="kpi ok"><span>Exact / &lt;=2px Matches</span><b>${counts.MATCH}</b></div>
    <div class="kpi tok"><span>Intentional @enduragent/ui Tokens</span><b>${counts.INTENTIONAL_TOKEN}</b></div>
    <div class="kpi drift"><span>CSS Drifts</span><b>${counts.DRIFT}</b></div>
    <div class="kpi drift"><span>WCAG AA Contrast Alerts</span><b>${contrastFindings.length}</b></div>
  </div>
  <h2>1. Computed CSS Comparison (${diffs.length} checks)</h2>
  <div class="tabs">
    <button class="on" onclick="filterRows('DRIFT', this)">Drifts only (${driftRows.length})</button>
    <button onclick="filterRows('INTENTIONAL_TOKEN', this)">Intentional tokens (${tokenRows.length})</button>
    <button onclick="filterRows('ALL', this)">All (${diffs.length})</button>
  </div>
  <table id="css-table">
    <thead><tr><th>Board</th><th>Role</th><th>Property</th><th>Claude Design</th><th>Live App</th><th>Status</th><th>Note</th></tr></thead>
    <tbody>
      ${diffs
        .map(
          (d) =>
            `<tr data-status="${d.status}" style="${d.status === "DRIFT" ? "" : "display:none"}"><td><b>${escapeHtml(d.board)}</b></td><td><code>${escapeHtml(d.role)}</code></td><td><code>${escapeHtml(d.prop)}</code></td><td>${renderSwatch(d.designVal)}</td><td>${renderSwatch(d.liveVal)}</td><td><span class="badge b-${d.status}">${d.status}</span></td><td>${escapeHtml(d.note)}</td></tr>`,
        )
        .join("\n")}
    </tbody>
  </table>
  <h2>2. Live WCAG AA Contrast Scan (${contrastFindings.length} alerts)</h2>
  <table>
    <thead><tr><th>State</th><th>Text</th><th>Font</th><th>FG</th><th>Effective BG</th><th>Contrast</th></tr></thead>
    <tbody>
      ${contrastFindings
        .map(
          (c) =>
            `<tr><td><b>${escapeHtml(c.board)}</b></td><td>${escapeHtml(c.text)}</td><td><code>${escapeHtml(c.fontSize)}</code></td><td>${renderSwatch(c.fg)}</td><td>${renderSwatch(c.bg)}</td><td><b>${c.cr}:1</b></td></tr>`,
        )
        .join("\n")}
    </tbody>
  </table>
  <h2>3. Side-by-Side Visual Gallery (${pairs.length} boards)</h2>
  ${galleryHtml}
</main>
<script>
function filterRows(status, btn) {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.remove('on'));
  btn.classList.add('on');
  document.querySelectorAll('#css-table tbody tr').forEach(tr => {
    tr.style.display = (status === 'ALL' || tr.dataset.status === status) ? '' : 'none';
  });
}
</script>
</body>
</html>`;

  const outHtml = path.join(args.outDir, "design-parity-audit.html");
  fs.writeFileSync(outHtml, html);

  console.log(`Audit complete: ${outJson}`);
  console.log(`Gallery HTML:   ${outHtml}`);
  console.log(
    `Counts: MATCH=${counts.MATCH} INTENTIONAL_TOKEN=${counts.INTENTIONAL_TOKEN} DRIFT=${counts.DRIFT} CONTRAST=${contrastFindings.length} OVERFLOW=${overflowStates.length}`,
  );

  if (args.failOnDrift && counts.DRIFT > 0) process.exit(1);
  if (args.failOnContrast && contrastFindings.length > 0) process.exit(1);
}

main();
