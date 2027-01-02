import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const run = promisify(execFile);
const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(desktopRoot, "../..");
const generatedRoot = join(desktopRoot, "dist");
const expectedNativeFiles = {
  darwin: ["keychain-binding.node"],
  win32: ["windows-store-binding.node"],
} as Partial<Record<NodeJS.Platform, readonly string[]>>;

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function generate(): Promise<void> {
  await run(process.execPath, ["--import", "tsx", "scripts/build-self-test-resources.ts"], {
    cwd: desktopRoot,
    env: { ...process.env, FORCE_COLOR: undefined, NO_COLOR: undefined },
  });
}

beforeAll(async () => {
  await mkdir(join(generatedRoot, "self-test-asar/stale"), { recursive: true });
  await writeFile(join(generatedRoot, "self-test-asar/stale/left-over.json"), "{}\n");
  await generate();
  await generate();
}, 180_000);

describe("packaged self-test resources", () => {
  it("stages only the native modules inside the app archive", async () => {
    const staged = join(generatedRoot, "self-test-asar");
    expect(await readdir(staged)).toEqual(
      (expectedNativeFiles[process.platform] ?? []).length === 0 ? [] : ["native"],
    );
    if ((expectedNativeFiles[process.platform] ?? []).length > 0) {
      expect((await readdir(join(staged, "native"))).sort()).toEqual(
        [...(expectedNativeFiles[process.platform] ?? [])].sort(),
      );
    }
  });

  it("clears what an earlier build left in the staging folder", async () => {
    expect(await exists(join(generatedRoot, "self-test-asar/stale"))).toBe(false);
  });

  it("packages the staged folder into the archive and nothing beside it", async () => {
    const builder = await readFile(join(desktopRoot, "electron-builder.yml"), "utf8");
    expect(builder).toContain("from: dist/self-test-asar\n    to: .");
    expect(builder).not.toContain("extraResources");
  });

  it("builds without the metric code or its fixtures", async () => {
    const source = await readFile(
      join(desktopRoot, "scripts/build-self-test-resources.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/@enduragent\/kernel|fixtures|matrix|esbuild/u);
  });

  it("keeps generated artifacts outside tracked source", async () => {
    try {
      await lstat(join(repositoryRoot, ".git"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const ignoreRules = await readFile(join(repositoryRoot, ".gitignore"), "utf8");
      expect(ignoreRules.split(/\r?\n/u)).toContain("dist/");
      return;
    }
    const ignore = await run("git", ["check-ignore", "apps/desktop/dist/self-test-asar"], {
      cwd: repositoryRoot,
    });
    expect(ignore.stdout.trim()).toBe("apps/desktop/dist/self-test-asar");
  });
});
