import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  collectUiTokenViolations,
  compareUiTokenBaseline,
  main,
  summarizeViolations,
} from "./check-ui-tokens.js";

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "ui-tokens-"));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function write(relativePath: string, contents: string): string {
  const path = join(tempDir, relativePath);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, contents, "utf8");
  return path;
}

describe("collectUiTokenViolations", () => {
  it("accepts @enduragent/ui scale classes, semantic tokens, and prose containing rounded", () => {
    write(
      "apps/desktop-renderer/src/ui/Clean.tsx",
      `export function Clean() {
  const note = "Values are rounded to the nearest watt.";
  return (
    <div
      className="rounded-card border border-line bg-surface text-sm text-ink hover:bg-surface-2"
      style={{ width: "50%", color: "var(--ink)", borderRadius: 0 }}
    >
      <span className="rounded-chip text-xs text-ink-2">{note}</span>
      <span className="rounded-ctl text-base text-ink-3" />
      <span className="rounded-full text-lg" />
      <span className="rounded-none text-xl bg-[color-mix(in_srgb,var(--surface)_88%,transparent)]" />
    </div>
  );
}
`,
    );
    write(
      "apps/desktop-renderer/src/theme/clean.css",
      `@theme inline {
  --color-warn-ink: color-mix(in srgb, var(--warn) 75%, var(--ink));
}
.box {
  font-size: var(--font-size-sm);
  border-radius: 0;
  color: var(--ink);
}
`,
    );
    expect(collectUiTokenViolations(tempDir)).toEqual([]);
  });

  it("flags arbitrary and unmapped font sizes, radii, raw colors, and inline style literals", () => {
    write(
      "apps/desktop-renderer/src/ui/Drift.tsx",
      `export function Drift() {
  return (
    <div
      className="text-[12.5px] [&_p]:text-[13px] text-2xl rounded-[4px] rounded rounded-2xl bg-red-500 text-[#123456] hover:border-slate-300"
      style={{ fontSize: "13px", borderRadius: "4px", backgroundColor: "#ffffff" }}
    />
  );
}
`,
    );
    const hits = collectUiTokenViolations(tempDir);
    const summary = hits.map((hit) => `${hit.rule}:${hit.token}`);
    expect(summary).toEqual([
      "font-size:text-[12.5px]",
      "font-size:[&_p]:text-[13px]",
      "font-size:text-2xl",
      "corner-radius:rounded-[4px]",
      "corner-radius:rounded",
      "corner-radius:rounded-2xl",
      "raw-color:bg-red-500",
      "raw-color:text-[#123456]",
      "raw-color:hover:border-slate-300",
      'font-size:fontSize: "13px"',
      'corner-radius:borderRadius: "4px"',
      'raw-color:backgroundColor: "#ffffff"',
    ]);
  });

  it("flags raw CSS font-size, border-radius, and color literals while ignoring comments", () => {
    write(
      "apps/desktop-renderer/src/theme/drift.css",
      `/* #ff0000 font-size: 13px; border-radius: 4px; */
.bad {
  font-size: 13px;
  border-radius: 4px;
  color: #16202b;
  background: rgba(0, 0, 0, 0.5);
}
`,
    );
    const hits = collectUiTokenViolations(tempDir);
    expect(hits.map((hit) => hit.rule)).toEqual([
      "font-size",
      "corner-radius",
      "raw-color",
      "raw-color",
    ]);
  });

  it("scans renderer HTML entrypoints for off-scale classes", () => {
    write(
      "apps/desktop-renderer/index.html",
      `<!doctype html><html><body class="rounded-[4px] text-[13px] bg-blue-500"></body></html>`,
    );
    const hits = collectUiTokenViolations(tempDir);
    expect(hits.map((hit) => hit.rule)).toEqual(["corner-radius", "font-size", "raw-color"]);
  });
});

describe("compareUiTokenBaseline and main", () => {
  it("fails on new violations and allows shrinking with --update-baseline", () => {
    write(
      "apps/desktop-renderer/src/ui/Legacy.tsx",
      `export const A = "text-[12.5px] rounded-[4px]";\n`,
    );
    expect(main([tempDir, "--update-baseline"])).toBe(0);
    expect(main([tempDir])).toBe(0);

    write(
      "apps/desktop-renderer/src/ui/Legacy.tsx",
      `export const A = "text-[12.5px] text-[13px] rounded-[4px]";\n`,
    );
    expect(main([tempDir])).toBe(1);
    expect(main([tempDir, "--update-baseline"])).toBe(1);

    write("apps/desktop-renderer/src/ui/Legacy.tsx", `export const A = "text-xs rounded-ctl";\n`);
    expect(main([tempDir])).toBe(0);
    expect(main([tempDir, "--update-baseline"])).toBe(0);

    const updated = JSON.parse(
      readFileSync(join(tempDir, "tools/ui-tokens-baseline.json"), "utf8"),
    );
    expect(updated).toEqual({ "font-size": {}, "corner-radius": {}, "raw-color": {} });
  });

  it("reports exceeded and shrunk counts accurately", () => {
    const diff = compareUiTokenBaseline(
      summarizeViolations([
        {
          file: "a.tsx",
          line: 1,
          column: 1,
          rule: "font-size",
          token: "text-[13px]",
          fix: "",
        },
        {
          file: "a.tsx",
          line: 2,
          column: 1,
          rule: "font-size",
          token: "text-[13px]",
          fix: "",
        },
      ]),
      {
        "font-size": { "a.tsx": 1, "b.tsx": 3 },
        "corner-radius": {},
        "raw-color": {},
      },
    );
    expect(diff.exceeded).toEqual([{ rule: "font-size", file: "a.tsx", baseline: 1, current: 2 }]);
    expect(diff.shrunk).toBe(3);
  });

  it("passes on the committed repository", () => {
    expect(main([])).toBe(0);
  });
});
