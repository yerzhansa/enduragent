import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  DEFAULT_DESIGN_SELECTORS,
  sampleDesignDocument,
  type DesignBoardSample,
  type RoleMetrics,
} from "./dom-sampler.ts";

export interface BoardPage {
  setViewportSize(size: { width: number; height: number }): Promise<void>;
  setContent(html: string, options: { waitUntil: "load" }): Promise<void>;
  screenshot(options: { path: string; fullPage: boolean }): Promise<unknown>;
  evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R>;
  close(): Promise<void>;
}

export interface BoardBrowser {
  newPage(options: { deviceScaleFactor: number }): Promise<BoardPage>;
}

export interface BoardJob {
  readonly html: string;
  readonly width: number;
  readonly height: number;
  readonly fullPage: boolean;
  readonly pngPath: string;
}

export async function renderBoards(
  browser: BoardBrowser,
  jobs: readonly BoardJob[],
  selectors: Readonly<Record<string, string>>,
): Promise<Record<string, RoleMetrics>[]> {
  const roles: Record<string, RoleMetrics>[] = [];
  for (const job of jobs) {
    // A page reused across board sizes can paint a later, smaller board as tiles of a stale surface.
    const page = await browser.newPage({ deviceScaleFactor: 2 });
    try {
      await page.setViewportSize({ width: job.width, height: job.height });
      await page.setContent(job.html, { waitUntil: "load" });
      await page.screenshot({ path: job.pngPath, fullPage: job.fullPage });
      roles.push(await page.evaluate(sampleDesignDocument, selectors));
    } finally {
      await page.close();
    }
  }
  return roles;
}

interface CanvasBoardInfo {
  readonly w?: number;
  readonly h?: number;
  readonly title?: string;
}

interface CanvasJson {
  readonly order?: readonly string[];
  readonly boards?: Readonly<Record<string, CanvasBoardInfo>>;
}

interface CliArgs {
  readonly designDir: string;
  readonly outDir: string;
  readonly boards: readonly string[] | null;
  readonly selectorsPath: string | null;
  readonly maxHeight: number;
}

function usage(): never {
  console.error(
    "Usage: node .agents/skills/verify-design-parity/scripts/render-boards.ts \\\n" +
      "  --design-dir <dir> --out <dir> [--boards a.dc.html,b.dc.html] [--selectors custom.json] [--max-height 2400]",
  );
  process.exit(2);
}

function parseArgs(argv: readonly string[]): CliArgs {
  let designDir = "";
  let outDir = "";
  let boards: string[] | null = null;
  let selectorsPath: string | null = null;
  let maxHeight = 2400;

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--help" || flag === "-h") usage();
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      console.error(`Missing value for ${flag ?? "(unknown)"}`);
      usage();
    }
    if (flag === "--design-dir") {
      designDir = path.resolve(next);
      i += 1;
    } else if (flag === "--out") {
      outDir = path.resolve(next);
      i += 1;
    } else if (flag === "--boards") {
      boards = next
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      i += 1;
    } else if (flag === "--selectors") {
      selectorsPath = path.resolve(next);
      i += 1;
    } else if (flag === "--max-height") {
      maxHeight = Number.parseInt(next, 10);
      if (!Number.isFinite(maxHeight) || maxHeight < 200) usage();
      i += 1;
    } else {
      console.error(`Unknown argument: ${flag}`);
      usage();
    }
  }

  if (!designDir || !outDir) usage();
  return { designDir, outDir, boards, selectorsPath, maxHeight };
}

function resolveChromeExecutable(): string | undefined {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function wrapDcHtml(raw: string): string {
  const match = raw.match(/<helmet>([\s\S]*?)<\/helmet>/i);
  const head = match ? (match[1] ?? "") : "";
  const body = match ? raw.replace(match[0], "") : raw;
  return `<!doctype html><html><head><meta charset="utf-8">${head}<style>html,body{margin:0;padding:0;}</style></head><body>${body}</body></html>`;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "../../../..");
  const desktopPkg = path.join(repoRoot, "apps/desktop/package.json");
  const require = createRequire(desktopPkg);
  const playwright = require("@playwright/test") as {
    readonly chromium: {
      launch(options: {
        executablePath?: string;
        headless: boolean;
      }): Promise<BoardBrowser & { close(): Promise<void> }>;
    };
  };

  const canvasPath = path.join(args.designDir, "canvas.json");
  const canvas: CanvasJson = fs.existsSync(canvasPath)
    ? (JSON.parse(fs.readFileSync(canvasPath, "utf8")) as CanvasJson)
    : {};

  let boardFiles: readonly string[];
  if (args.boards) {
    boardFiles = args.boards;
  } else if (canvas.order && canvas.order.length > 0) {
    boardFiles = canvas.order.filter((name) => fs.existsSync(path.join(args.designDir, name)));
  } else {
    boardFiles = fs
      .readdirSync(args.designDir)
      .filter((name) => name.endsWith(".dc.html"))
      .sort();
  }

  if (boardFiles.length === 0) {
    console.error(`No .dc.html boards found in ${args.designDir}`);
    process.exit(1);
  }

  const customSelectors: Record<string, string> = args.selectorsPath
    ? (JSON.parse(fs.readFileSync(args.selectorsPath, "utf8")) as Record<string, string>)
    : {};
  const selectors: Record<string, string> = { ...DEFAULT_DESIGN_SELECTORS, ...customSelectors };

  const boardsOut = path.join(args.outDir, "boards");
  fs.mkdirSync(boardsOut, { recursive: true });

  const boards = boardFiles.map((name) => {
    const boardPath = path.join(args.designDir, name);
    if (!fs.existsSync(boardPath)) {
      console.error(`Board file not found: ${boardPath}`);
      process.exit(1);
    }
    const info = canvas.boards?.[name] ?? {};
    const w = info.w ?? 1280;
    const fullH = info.h ?? 840;
    const png = name.replace(/\.dc\.html$/u, ".png");
    const job: BoardJob = {
      html: wrapDcHtml(fs.readFileSync(boardPath, "utf8")),
      width: w,
      height: Math.min(fullH, args.maxHeight),
      fullPage: fullH <= args.maxHeight,
      pngPath: path.join(boardsOut, png),
    };
    return { name, job, sample: { title: info.title ?? name, w, h: fullH, png } };
  });

  const executablePath = resolveChromeExecutable();
  const browser = await playwright.chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
  });
  let roles: Record<string, RoleMetrics>[];
  try {
    roles = await renderBoards(
      browser,
      boards.map((board) => board.job),
      selectors,
    );
  } finally {
    await browser.close();
  }
  const results: Record<string, DesignBoardSample> = Object.fromEntries(
    boards.map((board, i) => [board.name, { ...board.sample, roles: roles[i] ?? {} }]),
  );

  const outJson = path.join(args.outDir, "design-metrics.json");
  fs.writeFileSync(outJson, `${JSON.stringify(results, null, 2)}\n`);
  console.log(`Rendered and sampled ${Object.keys(results).length} board(s) -> ${outJson}`);
}

const isCli =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) await main();
