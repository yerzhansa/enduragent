import type { ChildProcess } from "node:child_process";

export const LOGIN_CHECK_QUIT_FRAME = '{"type":"enduragent-login-check","command":"quit"}\n';

interface QuitInput {
  on(event: "data", listener: (chunk: string) => void): unknown;
  once(event: "end" | "error", listener: () => void): unknown;
  resume(): unknown;
  setEncoding(encoding: BufferEncoding): unknown;
}

export function installQuitControl(input: QuitInput, quit: () => void): void {
  let source = "";
  let valid = true;
  input.setEncoding("utf8");
  input.on("data", (chunk) => {
    if (!valid) return;
    source += chunk;
    valid = LOGIN_CHECK_QUIT_FRAME.startsWith(source);
  });
  input.once("error", () => {
    valid = false;
  });
  input.once("end", () => {
    if (valid && source === LOGIN_CHECK_QUIT_FRAME) quit();
  });
  input.resume();
}

export async function runLoginCheckStartup(input: {
  readonly input: QuitInput;
  readonly beforeImport: () => void;
  readonly importProduction: () => Promise<unknown>;
  readonly quit: () => void;
  readonly report: (diagnostic: string) => void;
  readonly exit: (code: number) => void;
}): Promise<void> {
  try {
    installQuitControl(input.input, input.quit);
    input.beforeImport();
    await input.importProduction();
  } catch (error) {
    try {
      input.report(`packaged login check could not start the app: ${String(error)}`);
    } finally {
      input.exit(1);
    }
  }
}

export type ApplicationExit =
  | {
      readonly state: "exited";
      readonly code: number | null;
      readonly signal: NodeJS.Signals | null;
    }
  | { readonly state: "failed"; readonly error: Error };

export function observeApplicationExit(child: ChildProcess): Promise<ApplicationExit> {
  return new Promise((resolve) => {
    child.once("error", (error) => resolve({ state: "failed", error }));
    child.once("exit", (code, signal) => resolve({ state: "exited", code, signal }));
  });
}

export function applicationExitIsClean(exit: ApplicationExit): boolean {
  return exit.state === "exited" && exit.code === 0 && exit.signal === null;
}

export interface BundleScanResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export function packagedProcessIds(
  result: BundleScanResult,
  bundleRoot: string,
): readonly number[] {
  if (!bundleRoot.endsWith(".app")) throw new TypeError("packaged bundle root is invalid");
  if ((result.code !== 0 && result.code !== 1) || result.stderr !== "") {
    throw new TypeError(`packaged process scan failed: ${result.code} ${result.stderr}`);
  }
  if (result.code === 0 && result.stdout === "") {
    throw new TypeError("packaged process scan is empty");
  }
  const owners = new Set<number>();
  let owner: number | undefined;
  for (const field of result.stdout.split(/[\0\n]+/u)) {
    if (field === "" || field === "ftxt") continue;
    if (/^p[1-9]\d*$/u.test(field)) {
      owner = Number(field.slice(1));
    } else if (owner !== undefined && field.startsWith(`n${bundleRoot}/`)) {
      owners.add(owner);
    } else {
      throw new TypeError(`packaged process scan is outside the test package: ${field}`);
    }
  }
  return [...owners];
}

export async function remainingPackagedProcesses(input: {
  readonly scan: () => Promise<readonly number[]>;
  readonly wait: () => Promise<void>;
  readonly attempts: number;
}): Promise<readonly number[]> {
  let clearScans = 0;
  let latest: readonly number[] = [];
  for (let attempt = 0; attempt < input.attempts; attempt += 1) {
    const found = await input.scan();
    if (found.length === 0) {
      clearScans += 1;
      if (clearScans === 3) return [];
    } else {
      clearScans = 0;
      latest = found;
    }
    await input.wait();
  }
  if (latest.length === 0) throw new Error("packaged process scan did not finish");
  return latest;
}
