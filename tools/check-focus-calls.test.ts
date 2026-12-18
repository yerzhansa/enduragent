import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { disallowedFocusCalls, main } from "./check-focus-calls.js";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "focus-calls-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function write(path: string, contents: string): void {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, contents, "utf8");
}

describe("check-focus-calls", () => {
  it("flags a direct .focus() call in renderer source, plain or optional", () => {
    write(
      "apps/desktop-renderer/src/ui/Thing.tsx",
      [
        "export function a(el: HTMLElement) {",
        "  el.focus();",
        "  el?.focus({ preventScroll: true });",
        "}",
      ].join("\n"),
    );
    expect(disallowedFocusCalls(root)).toEqual([
      { file: "apps/desktop-renderer/src/ui/Thing.tsx", line: 2, column: 6 },
      { file: "apps/desktop-renderer/src/ui/Thing.tsx", line: 3, column: 7 },
    ]);
    expect(main([root])).toBe(1);
  });

  it("allows the shared focus owner, test files and files on the allowlist", () => {
    write(
      "apps/desktop-renderer/src/ui/focus-landing.ts",
      "export const f = (el: HTMLElement) => el.focus();\n",
    );
    write(
      "apps/desktop-renderer/src/ui/Thing.test.tsx",
      "export const f = (el: HTMLElement) => el.focus();\n",
    );
    write(
      "apps/desktop-renderer/src/boot.ts",
      "export const f = (el: HTMLElement) => el.focus();\n",
    );
    write("tools/focus-calls-allowlist.txt", "apps/desktop-renderer/src/boot.ts\n");
    expect(disallowedFocusCalls(root)).toEqual([]);
    expect(main([root])).toBe(0);
  });

  for (const [kind, code] of [
    ["bracket access", 'export const f = (el: HTMLElement) => el["focus"]();'],
    ["optional bracket access", 'export const f = (el?: HTMLElement) => el?.["focus"]();'],
    ["call", "export const f = (el: HTMLElement) => HTMLElement.prototype.focus.call(el);"],
    ["apply", "export const f = (el: HTMLElement) => HTMLElement.prototype.focus.apply(el, []);"],
    ["bind", "export const f = (el: HTMLElement) => el.focus.bind(el);"],
  ] as const) {
    it(`flags a focus move written as ${kind}`, () => {
      write("apps/desktop-renderer/src/ui/Thing.ts", `${code}\n`);
      expect(disallowedFocusCalls(root)).toHaveLength(1);
    });
  }

  it("ignores a focus property that is not called and a call named focusSomething", () => {
    write(
      "apps/desktop-renderer/src/ui/Thing.ts",
      "export const g = (el: HTMLElement) => { const f = el.focus; focusTextBox(el); return f; };\n",
    );
    expect(disallowedFocusCalls(root)).toEqual([]);
  });

  it("the renderer has no direct .focus() call outside the shared focus check", () => {
    expect(disallowedFocusCalls(REPO)).toEqual([]);
  });
});
