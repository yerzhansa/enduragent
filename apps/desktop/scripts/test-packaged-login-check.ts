import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { connectCdp } from "./support/desktop-cdp.js";
import { createLoginCheckPackagePlan } from "./support/packaged-login-check/package-plan.js";
import {
  applicationExitIsClean,
  LOGIN_CHECK_QUIT_FRAME,
  observeApplicationExit,
  packagedProcessIds,
  remainingPackagedProcesses,
  type ApplicationExit,
} from "./support/packaged-login-check/process-safety.js";
import {
  ACCEPTANCE_OS_LOGIN_MARKER_ENV,
  ACCEPTANCE_OS_LOGIN_MARKER_VALUE,
} from "./support/packaged-login-check/startup-mode.js";

const SETTLE_MS = 2_000;
const STEP_TIMEOUT_MS = 60_000;
const CLOSED_PROXY = "http://127.0.0.1:9";
const STAGE = "desktop-startup-stage";
const { applicationPath, executablePath } = createLoginCheckPackagePlan();

interface RunningApplication {
  readonly child: ChildProcess;
  readonly exit: Promise<ApplicationExit>;
  readonly output: () => string;
}

interface PageTarget {
  readonly type: string;
  readonly url: string;
  readonly webSocketDebuggerUrl: string;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function launch(
  args: readonly string[],
  environment: Record<string, string>,
  controlled: boolean,
): RunningApplication {
  const child = spawn(executablePath, args, {
    env: environment,
    stdio: [controlled ? "pipe" : "ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk) => {
      output += String(chunk);
    });
  }
  return { child, exit: observeApplicationExit(child), output: () => output };
}

function isRunning(app: RunningApplication): boolean {
  return app.child.exitCode === null && app.child.signalCode === null;
}

async function waitUntil(
  description: string,
  app: RunningApplication,
  predicate: () => boolean | Promise<boolean>,
): Promise<void> {
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    assert(isRunning(app), `the app stopped while waiting for ${description}`);
    await delay(50);
  }
  throw new Error(`timed out waiting for ${description}`);
}

async function exitWithin(app: RunningApplication, description: string): Promise<void> {
  const exit = await Promise.race([app.exit, delay(STEP_TIMEOUT_MS, undefined, { ref: false })]);
  assert(exit !== undefined, `${description} did not exit`);
  assert(applicationExitIsClean(exit), `${description} was not clean: ${JSON.stringify(exit)}`);
}

function scanPackagedProcesses(): readonly number[] {
  const scan = spawnSync(
    "/usr/sbin/lsof",
    ["-n", "-P", "-w", "-a", "-d", "txt", "+D", applicationPath, "-F0pn"],
    { encoding: "utf8", timeout: 10_000 },
  );
  return packagedProcessIds(
    { code: scan.status, stdout: scan.stdout, stderr: scan.stderr },
    applicationPath,
  );
}

function packagedProcessesLeftBehind(): Promise<readonly number[]> {
  return remainingPackagedProcesses({
    scan: async () => scanPackagedProcesses(),
    wait: () => delay(100),
    attempts: 15,
  });
}

async function stopPackagedProcesses(): Promise<void> {
  for (const pid of scanPackagedProcesses()) {
    try {
      process.kill(pid, "SIGKILL");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
    }
  }
  const remaining = await packagedProcessesLeftBehind();
  assert(remaining.length === 0, `could not stop test package processes ${remaining.join(", ")}`);
}

function windowsOf(app: RunningApplication): () => Promise<readonly PageTarget[]> {
  return async () => {
    const port = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//u.exec(app.output())?.[1];
    assert(port !== undefined, "the app did not report its debugging port");
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: AbortSignal.timeout(5_000),
    });
    const targets = (await response.json()) as readonly PageTarget[];
    return targets.filter((target) => target.type === "page");
  };
}

async function staysAt(
  expected: number,
  description: string,
  app: RunningApplication,
  windows: () => Promise<readonly PageTarget[]>,
): Promise<void> {
  const deadline = Date.now() + SETTLE_MS;
  while (Date.now() < deadline) {
    const open = (await windows()).length;
    assert(open === expected, `${description}: expected ${expected} windows, found ${open}`);
    assert(isRunning(app), `${description}: the app stopped`);
    await delay(100);
  }
}

async function main(): Promise<void> {
  assert(
    process.platform === "darwin" && process.arch === "arm64",
    "this check needs an arm64 Mac",
  );
  assert(existsSync(executablePath), "build the login check package first");
  const earlier = scanPackagedProcesses();
  assert(earlier.length === 0, `the test package is already running: ${earlier.join(", ")}`);

  const scratch = await mkdtemp(join(await realpath("/tmp"), "elc-"));
  const home = join(scratch, "home");
  const athleteHome = join(scratch, "athlete");
  const userData = join(scratch, "user-data");
  const preferences = join(userData, "desktop-preferences-v1");
  for (const directory of [home, athleteHome, preferences]) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
  }
  await writeFile(
    join(preferences, "background-at-login.json"),
    `${JSON.stringify({ schemaVersion: 2, enabled: true, loginLaunchBehavior: "background" })}\n`,
    { mode: 0o600 },
  );
  const environment = {
    HOME: home,
    ENDURAGENT_HOME: athleteHome,
    ENDURAGENT_ACCEPTANCE_HIDDEN: "1",
    NODE_USE_ENV_PROXY: "1",
    HTTP_PROXY: CLOSED_PROXY,
    HTTPS_PROXY: CLOSED_PROXY,
    NO_PROXY: "127.0.0.1,localhost",
  };
  const started = Date.now();
  const report = (step: string): void => {
    process.stdout.write(`[login check] ${step} (${Date.now() - started} ms)\n`);
  };
  let app: RunningApplication | undefined;

  try {
    app = launch(
      [`--user-data-dir=${userData}`, "--remote-debugging-port=0"],
      { ...environment, [ACCEPTANCE_OS_LOGIN_MARKER_ENV]: ACCEPTANCE_OS_LOGIN_MARKER_VALUE },
      true,
    );
    const primary = app;
    const windows = windowsOf(primary);
    const openAgain = async (): Promise<void> => {
      const second = launch([`--user-data-dir=${userData}`], environment, false);
      await exitWithin(second, "the second launch");
      await waitUntil("a window", primary, async () => (await windows()).length > 0);
      await staysAt(1, "opening the app again", primary, windows);
    };
    const closeWindow = async (): Promise<void> => {
      const [page] = await windows();
      assert(page !== undefined, "there is no window to close");
      const connection = await connectCdp(page.webSocketDebuggerUrl, () => undefined);
      await connection.call("Runtime.evaluate", {
        expression: "setTimeout(() => window.close(), 0)",
      });
      await waitUntil("the window to close", primary, async () => (await windows()).length === 0);
      connection.socket.close();
    };

    await waitUntil("the app to start", primary, () =>
      [`${STAGE} background-ready`, `${STAGE} show-main-window`].some((line) =>
        primary.output().includes(line),
      ),
    );
    assert(
      primary
        .output()
        .includes("desktop-credential-backend refused encryption-unavailable not-team"),
      "the test package could use the Keychain",
    );
    assert(
      primary.child.pid !== undefined && scanPackagedProcesses().includes(primary.child.pid),
      "the process scan does not see the running app",
    );
    await staysAt(0, "a start at login", primary, windows);
    report("a start at login opened no window and the app keeps running");

    await openAgain();
    report("opening the app again showed exactly one window");

    await waitUntil("the window to load", primary, () =>
      primary.output().includes(`${STAGE} main-window-navigated`),
    );
    await closeWindow();
    await staysAt(0, "closing the window", primary, windows);
    await openAgain();
    report("closing the window kept the app running, and it opened a window again");

    primary.child.stdin?.end(LOGIN_CHECK_QUIT_FRAME);
    await exitWithin(primary, "quit");
    report("quit exited with code 0 and no signal");

    const leftBehind = await packagedProcessesLeftBehind();
    assert(
      leftBehind.length === 0,
      `quit left test package processes behind: ${leftBehind.join(", ")}`,
    );
    report("three scans in a row found no process of the test package");
  } catch (error) {
    process.stderr.write(`${app?.output().slice(-4_000) ?? ""}\n`);
    process.stderr.write(`[login check] FAILED: ${String(error)}\n`);
    process.exitCode = 1;
  } finally {
    await stopPackagedProcesses();
    await rm(scratch, { recursive: true, force: true });
  }
}

await main();
