import { readFileSync, readdirSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const testsRoot = dirname(fileURLToPath(import.meta.url));

function testSources(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) return testSources(path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

const thisFile = fileURLToPath(import.meta.url);
const sources = testSources(testsRoot)
  .filter((path) => path !== thisFile)
  .map((path) => ({
    file: relative(testsRoot, path),
    text: readFileSync(path, "utf8").replace(/\s+/gu, ""),
  }));

describe("network guard coverage", () => {
  it("routes every Playwright Electron launch through the guard", () => {
    const unguarded = sources.flatMap(({ file, text }) => {
      const launches = text.split("_electron.launch(").length - 1;
      const guarded = text.split("_electron.launch(guardedLaunchOptions(networkGuard,").length - 1;
      return launches === guarded ? [] : [file];
    });

    expect(unguarded).toEqual([]);
  });

  it("routes every directly spawned Electron app through the guard", () => {
    const unguarded = sources
      .filter(({ text }) => text.includes("spawn(") && text.includes("resolveElectronBinary()"))
      .filter(
        ({ text }) =>
          !text.includes("guardedLaunchOptions(networkGuard,") &&
          !text.includes("networkGuard.nodeArguments"),
      )
      .map(({ file }) => file);

    expect(unguarded).toEqual([]);
  });

  it("gives every directly spawned Electron app the guarded environment with the Claude Code stand-in", () => {
    const unguarded = sources
      .filter(({ text }) => text.includes("spawn(") && text.includes("resolveElectronBinary()"))
      .filter(({ text }) => !text.includes("env:guardedEnvironment(networkGuard,"))
      .map(({ file }) => file);

    expect(unguarded).toEqual([]);
  });
});
