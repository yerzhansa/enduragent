import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertClaudeCliContained } from "./helpers/claude-cli-guard.js";
import {
  guardedLaunchOptions,
  startNetworkGuard,
  type NetworkGuard,
} from "./helpers/network-guard.js";

const windows = process.platform === "win32";
const folders: string[] = [];
let guard: NetworkGuard | undefined;

async function folder(name: string): Promise<string> {
  const path = await realpath(await mkdtemp(join(tmpdir(), `claude-cli-guard-${name}-`)));
  folders.push(path);
  return path;
}

async function plantClaude(directory: string, says: string): Promise<string> {
  await mkdir(directory, { recursive: true });
  const path = join(directory, windows ? "claude.cmd" : "claude");
  await writeFile(path, windows ? `@echo ${says}\r\n` : `#!/bin/sh\necho "${says}"\n`);
  await chmod(path, 0o755);
  return path;
}

async function startGuard(): Promise<NetworkGuard> {
  guard = await startNetworkGuard(await folder("guard"));
  return guard;
}

afterEach(async () => {
  await guard?.close();
  guard = undefined;
  await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("Claude Code in an app launched by a test", () => {
  it("never resolves to the machine's own claude, even when it is first on PATH", async () => {
    const machine = await folder("machine-bin");
    await plantClaude(machine, "the machine's Claude Code");
    const started = await startGuard();

    const { env } = guardedLaunchOptions(started, {
      env: { PATH: [machine, "/usr/bin", "/bin"].join(delimiter), HOME: await folder("home") },
    });

    if (!windows) {
      const answer = execFileSync("/bin/sh", ["-c", "claude --version"], { env, encoding: "utf8" });
      expect(answer).not.toContain("the machine's Claude Code");
      expect(answer).toContain("Claude Code stand-in");
    }
    expect(env?.PATH?.split(delimiter)[0]).toBe(started.claudeCli.directory);
    expect(env?.CLAUDE_CLI_PATH).toBe(started.claudeCli.path);
    expect(env?.ENDURAGENT_CLAUDE_CLI_DISABLED).toBe("1");
  });

  it("turns Claude Code off even when the machine's environment turns it on", async () => {
    const started = await startGuard();

    const { env } = guardedLaunchOptions(started, {
      env: { PATH: "/usr/bin", ENDURAGENT_CLAUDE_CLI_DISABLED: "0" },
    });

    expect(env?.ENDURAGENT_CLAUDE_CLI_DISABLED).toBe("1");
  });

  it("refuses to launch when CLAUDE_CLI_PATH points outside the test folders", async () => {
    const started = await startGuard();

    expect(() =>
      guardedLaunchOptions(started, {
        env: { PATH: "/usr/bin", CLAUDE_CLI_PATH: "/opt/homebrew/bin/claude" },
      }),
    ).toThrow(/Refusing to launch the app: it would run Claude Code from/u);
  });

  it("keeps a test's own stand-in in the temp folder, as the Claude check timeout test needs", async () => {
    const own = await plantClaude(await folder("own-stand-in"), "2.1.999 (Claude Code)");
    const started = await startGuard();

    const { env } = guardedLaunchOptions(started, {
      env: { PATH: "/usr/bin", CLAUDE_CLI_PATH: own },
    });

    expect(env?.CLAUDE_CLI_PATH).toBe(own);
    expect(env?.ENDURAGENT_CLAUDE_CLI_DISABLED).toBeUndefined();
  });

  it("refuses when CLAUDE_CLI_PATH is a stand-in but PATH still leads to the machine's claude", async () => {
    const machine = await folder("machine-bin");
    await plantClaude(machine, "the machine's Claude Code");
    const allowed = await folder("allowed");
    const own = await plantClaude(allowed, "2.1.999 (Claude Code)");

    expect(() =>
      assertClaudeCliContained({ PATH: machine, CLAUDE_CLI_PATH: own }, [allowed]),
    ).toThrow(/Refusing to launch the app/u);
  });

  it("refuses when the first claude on PATH lies outside the allowed folders", async () => {
    const machine = await folder("machine-bin");
    await plantClaude(machine, "the machine's Claude Code");
    const allowed = await folder("allowed");

    expect(() => assertClaudeCliContained({ PATH: machine }, [allowed])).toThrow(
      /Refusing to launch the app/u,
    );
    expect(() => assertClaudeCliContained({ PATH: machine }, [machine])).not.toThrow();
  });

  it.runIf(!windows)(
    "refuses when PATH has no claude but a well-known install in HOME has one",
    async () => {
      const home = await folder("home");
      await plantClaude(join(home, ".local", "bin"), "the machine's Claude Code");
      const allowed = await folder("allowed");

      expect(() => assertClaudeCliContained({ PATH: "", HOME: home }, [allowed])).toThrow(
        /Refusing to launch the app/u,
      );
    },
  );
});
