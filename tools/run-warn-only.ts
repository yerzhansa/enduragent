import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function runWarnOnly(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): number {
  const separator = argv.indexOf("--");
  const label = separator > 0 ? argv.slice(0, separator).join(" ").trim() : "";
  const commandArgs = separator >= 0 ? argv.slice(separator + 1) : [];
  if (label.length === 0 || commandArgs.length === 0) {
    console.error("run-warn-only: usage: run-warn-only.ts <label> -- <command> [args...]");
    return 1;
  }

  const [command, ...args] = commandArgs;
  const result = spawnSync(command, args, {
    stdio: "inherit",
    env,
  });

  if (result.error !== undefined) {
    emitWarning(`${label} failed to run (${result.error.message}, warn-only)`, env);
    return 0;
  }

  if (result.status !== 0) {
    const code = result.status ?? result.signal ?? "unknown";
    emitWarning(`${label} failed (exit ${String(code)}, warn-only)`, env);
  }
  return 0;
}

function emitWarning(message: string, env: NodeJS.ProcessEnv): void {
  if (env.GITHUB_ACTIONS === "true") {
    console.log(`::warning::${message}`);
  } else {
    console.warn(`WARNING: ${message}`);
  }
}

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

if (
  process.argv[1] !== undefined &&
  canonicalPath(resolve(process.argv[1])) === canonicalPath(fileURLToPath(import.meta.url))
) {
  process.exit(runWarnOnly(process.argv.slice(2)));
}
