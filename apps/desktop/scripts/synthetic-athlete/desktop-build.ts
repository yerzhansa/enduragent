import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export const DESKTOP_ROOT = resolve(import.meta.dirname, "../..");
const REPOSITORY_ROOT = resolve(DESKTOP_ROOT, "../..");

export const BUILD_COMMAND = [
  "pnpm --filter '@enduragent/desktop^...' build",
  "pnpm --filter @enduragent/desktop-renderer build",
  "pnpm --filter @enduragent/desktop build",
].join(" && ");

const OUTPUTS = [
  "out/main/index.js",
  "out/main/daemon-utility.js",
  "out/preload/index.cjs",
  "out/renderer/index.html",
];

function newestSource(directory: string): number {
  let newest = 0;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const path = join(directory, entry.name);
    const modified = entry.isDirectory() ? newestSource(path) : statSync(path).mtimeMs;
    if (modified > newest) newest = modified;
  }
  return newest;
}

function sourceDirectories(): string[] {
  const packages = join(REPOSITORY_ROOT, "packages");
  return [
    join(DESKTOP_ROOT, "src"),
    join(REPOSITORY_ROOT, "apps/desktop-renderer/src"),
    ...readdirSync(packages).map((name) => join(packages, name, "src")),
  ].filter((directory) => existsSync(directory));
}

export function staleDesktopBuild(): string | null {
  const missing = OUTPUTS.filter((output) => !existsSync(join(DESKTOP_ROOT, output)));
  if (missing.length > 0) return `missing ${missing.join(", ")}`;
  const builtAt = Math.min(
    ...OUTPUTS.map((output) => statSync(join(DESKTOP_ROOT, output)).mtimeMs),
  );
  const stale = sourceDirectories().filter((directory) => newestSource(directory) > builtAt);
  return stale.length === 0
    ? null
    : `older than source in ${stale.map((directory) => directory.slice(REPOSITORY_ROOT.length + 1)).join(", ")}`;
}
