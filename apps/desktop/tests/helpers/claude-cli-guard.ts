import { accessSync, constants, realpathSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join, relative, resolve, win32 } from "node:path";

type Environment = Readonly<Record<string, string | undefined>>;

export interface ClaudeCliStandIn {
  readonly directory: string;
  readonly path: string;
}

export async function writeClaudeCliStandIn(
  parent: string,
  platform: NodeJS.Platform = process.platform,
): Promise<ClaudeCliStandIn> {
  const directory = join(parent, "claude-stand-in");
  await mkdir(directory, { recursive: true });
  const windows = platform === "win32";
  const path = join(directory, windows ? "claude.cmd" : "claude");
  const script = windows
    ? [
        "@echo off",
        'if /i "%~1"=="--version" goto version',
        "exit /b 1",
        ":version",
        "echo 0.0.0 Claude Code stand-in",
        "exit /b 0",
        "",
      ]
    : [
        "#!/bin/sh",
        'if [ "$1" = "--version" ]; then',
        '  echo "0.0.0 (Claude Code stand-in)"',
        "  exit 0",
        "fi",
        "exit 1",
        "",
      ];
  await writeFile(path, script.join(windows ? "\r\n" : "\n"));
  await chmod(path, 0o755);
  return { directory, path };
}

function keyOf(env: Environment, key: string, platform: NodeJS.Platform): string {
  if (platform !== "win32" || env[key] !== undefined) return key;
  return Object.keys(env).find((candidate) => candidate.toUpperCase() === key) ?? key;
}

function valueOf(env: Environment, key: string, platform: NodeJS.Platform): string | undefined {
  return env[keyOf(env, key, platform)];
}

function executable(candidate: string, platform: NodeJS.Platform): boolean {
  try {
    accessSync(candidate, platform === "win32" ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function explicitClaudeCli(
  env: Environment,
  home: string,
  platform: NodeJS.Platform,
): string | null {
  const explicit = valueOf(env, "CLAUDE_CLI_PATH", platform);
  if (explicit === undefined || explicit === "") return null;
  const expanded =
    explicit === "~" || explicit.startsWith("~/") ? join(home, explicit.slice(1)) : explicit;
  if (platform === "win32") return win32.resolve(expanded);
  return isAbsolute(expanded) ? expanded : resolve(expanded);
}

function searchedClaudeCli(
  env: Environment,
  home: string,
  platform: NodeJS.Platform,
): string | null {
  const windows = platform === "win32";
  const names = windows ? ["claude.exe", "claude.cmd"] : ["claude"];
  const join_ = windows ? win32.join : join;
  for (const entry of (valueOf(env, "PATH", platform) ?? "").split(windows ? ";" : delimiter)) {
    if (entry === "") continue;
    for (const name of names) {
      const candidate = join_(entry, name);
      if (executable(candidate, platform)) return candidate;
    }
  }
  const wellKnown = windows
    ? [
        win32.join(home, ".local", "bin", "claude.exe"),
        win32.join(
          valueOf(env, "LOCALAPPDATA", platform) ?? win32.join(home, "AppData", "Local"),
          "Microsoft",
          "WinGet",
          "Links",
          "claude.exe",
        ),
        win32.join(
          valueOf(env, "APPDATA", platform) ?? win32.join(home, "AppData", "Roaming"),
          "npm",
          "claude.cmd",
        ),
      ]
    : [
        "/opt/homebrew/bin/claude",
        "/usr/local/bin/claude",
        join(home, ".local", "bin", "claude"),
        join(home, ".claude", "local", "claude"),
      ];
  return wellKnown.find((candidate) => executable(candidate, platform)) ?? null;
}

export function claudeCliCandidates(
  env: Environment,
  platform: NodeJS.Platform = process.platform,
): readonly string[] {
  const home = valueOf(env, platform === "win32" ? "USERPROFILE" : "HOME", platform) ?? homedir();
  return [explicitClaudeCli(env, home, platform), searchedClaudeCli(env, home, platform)].filter(
    (candidate): candidate is string => candidate !== null,
  );
}

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function inside(path: string, root: string): boolean {
  const between = relative(real(root), real(path));
  return between === "" || (!between.startsWith("..") && !isAbsolute(between));
}

export function testClaudeCliRoots(standIn: ClaudeCliStandIn): readonly string[] {
  return [standIn.directory, tmpdir(), ...(process.platform === "darwin" ? ["/tmp"] : [])];
}

export function assertClaudeCliContained(
  env: Environment,
  roots: readonly string[],
  platform: NodeJS.Platform = process.platform,
): void {
  const outside = claudeCliCandidates(env, platform).filter(
    (candidate) => !roots.some((root) => inside(candidate, root)),
  );
  if (outside.length === 0) return;
  throw new Error(
    `Refusing to launch the app: it would run Claude Code from ${outside.join(" or ")}, outside the test folders. ` +
      "Launch through guardedLaunchOptions/guardedEnvironment so the stand-in comes first.",
  );
}

export function containClaudeCli(
  env: Environment,
  standIn: ClaudeCliStandIn,
  platform: NodeJS.Platform = process.platform,
): Record<string, string> {
  const contained = Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const pathKey = keyOf(contained, "PATH", platform);
  const path = contained[pathKey];
  contained[pathKey] =
    path === undefined || path === ""
      ? standIn.directory
      : `${standIn.directory}${platform === "win32" ? ";" : delimiter}${path}`;
  const cliKey = keyOf(contained, "CLAUDE_CLI_PATH", platform);
  if (contained[cliKey] === undefined || contained[cliKey] === "") {
    contained[cliKey] = standIn.path;
    contained[keyOf(contained, "ENDURAGENT_CLAUDE_CLI_DISABLED", platform)] = "1";
  }
  assertClaudeCliContained(contained, testClaudeCliRoots(standIn), platform);
  return contained;
}
