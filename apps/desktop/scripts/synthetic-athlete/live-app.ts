import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, readFileSync, type WriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { waitForOwnPort, waitForPage, type LaunchDiagnostics } from "../support/desktop-cdp.js";
import { DESKTOP_ROOT } from "./desktop-build.js";
import type { TestAthlete } from "./test-athlete.js";
import { resolveElectronBinary } from "../electron-binary.js";

const LAUNCH_TIMEOUT_MS = 60_000;
const SCRUBBED_ENVIRONMENT =
  /^(?:INTERVALS_|ANTHROPIC_|OPENAI_|OPENROUTER_|GOOGLE_|GEMINI_|DEEPSEEK_|QWEN_|DASHSCOPE_|MINIMAX_|KIMI_|MOONSHOT_|ZAI_|LLM_|TELEGRAM_|CODEX_|CLAUDECODE$|CLAUDE_|ENDURAGENT_|ELECTRON_|NODE_OPTIONS$|FORCE_COLOR$|NO_COLOR$|CLICOLOR_FORCE$)/u;
const KEPT_ENVIRONMENT = new Set(["CLAUDE_CONFIG_DIR", "CLAUDE_CLI_PATH"]);

export interface AppHome {
  readonly root: string;
  readonly athleteHome: string;
  readonly userData: string;
  readonly handlePath: string;
  readonly logPath: string;
}

export interface RunningApp {
  readonly home: AppHome;
  readonly cdpUrl: string;
  readonly pid: number | undefined;
  readonly browser: Browser;
  readonly page: Page;
  readonly exited: Promise<void>;
  close(): Promise<void>;
}

export function launchEnvironment(
  source: Readonly<Record<string, string | undefined>>,
  home: AppHome,
  hidden: boolean,
): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (SCRUBBED_ENVIRONMENT.test(name) && !KEPT_ENVIRONMENT.has(name)) continue;
    environment[name] = value;
  }
  return {
    ...environment,
    LANG: "en_US.UTF-8",
    ENDURAGENT_HOME: home.athleteHome,
    ENDURAGENT_DEVELOPMENT_USER_DATA: home.userData,
    ENDURAGENT_ACCEPTANCE_CREDENTIAL_BACKEND: "memory",
    ENDURAGENT_DISPOSABLE_SAFE_STORAGE_CONTEXT: "1",
    ...(hidden ? { ENDURAGENT_ACCEPTANCE_HIDDEN: "1" } : {}),
  };
}

const UNIX_SOCKET_PATH_MAX_BYTES = process.platform === "darwin" ? 103 : 107;

export function daemonSocketPathProblem(
  athleteHome: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (platform === "win32") return null;
  const socketPath = join(athleteHome, "config", "upgrade.sock");
  const bytes = Buffer.byteLength(socketPath);
  return bytes <= UNIX_SOCKET_PATH_MAX_BYTES
    ? null
    : `the app home is too deep: the daemon's Unix socket ${socketPath} is ${bytes} bytes and this platform allows ${UNIX_SOCKET_PATH_MAX_BYTES}; pass --home with a shorter directory`;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function homeInUseBy(handlePath: string): number | null {
  if (!existsSync(handlePath)) return null;
  const handle: unknown = JSON.parse(readFileSync(handlePath, "utf8"));
  const pid = handle !== null && typeof handle === "object" && "pid" in handle ? handle.pid : null;
  return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 && processAlive(pid)
    ? pid
    : null;
}

export async function prepareHome(root: string): Promise<AppHome> {
  const home = {
    root,
    athleteHome: join(root, "h"),
    userData: join(root, "u"),
    handlePath: join(root, "handle.json"),
    logPath: join(root, "app.log"),
  };
  const problem = daemonSocketPathProblem(home.athleteHome);
  if (problem !== null) throw new Error(problem);
  const owner = homeInUseBy(home.handlePath);
  if (owner !== null) {
    throw new Error(
      `${root} is in use by a running app (pid ${owner}, see handle.json); connect to it over CDP or pass another --home`,
    );
  }
  await mkdir(home.athleteHome, { recursive: true, mode: 0o700 });
  await mkdir(home.userData, { recursive: true, mode: 0o700 });
  return home;
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolveExit) => child.once("exit", () => resolveExit()));
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
  await exited;
  clearTimeout(timer);
}

async function appPage(browser: Browser): Promise<Page> {
  const deadline = Date.now() + LAUNCH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const page = browser
      .contexts()
      .flatMap((context) => context.pages())
      .find((candidate) => candidate.url().startsWith("enduragent://app/"));
    if (page !== undefined) return page;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error("the Enduragent window did not open");
}

class RedactedLog {
  private readonly stream: WriteStream;
  private readonly pending = new Map<string, string>();

  constructor(
    path: string,
    private readonly redact: (text: string) => string,
  ) {
    this.stream = createWriteStream(path, { flags: "a", mode: 0o600 });
  }

  write(source: string, chunk: string): void {
    const lines = `${this.pending.get(source) ?? ""}${chunk}`.split("\n");
    this.pending.set(source, lines.pop() ?? "");
    for (const line of lines) this.line(source, line);
  }

  line(source: string, text: string): void {
    this.stream.write(`${new Date().toISOString()} ${source} ${this.redact(text)}\n`);
  }

  async close(): Promise<void> {
    for (const [source, rest] of this.pending) if (rest.length > 0) this.line(source, rest);
    this.pending.clear();
    await new Promise<void>((resolveClose) => this.stream.end(() => resolveClose()));
  }
}

export async function startApp(input: {
  readonly home: AppHome;
  readonly hidden: boolean;
  readonly log: (line: string) => void;
  readonly redact: (text: string) => string;
}): Promise<RunningApp> {
  const appLog = new RedactedLog(input.home.logPath, input.redact);
  let output = "";
  const child = spawn(
    resolveElectronBinary(),
    [DESKTOP_ROOT, "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1"],
    {
      cwd: DESKTOP_ROOT,
      env: launchEnvironment(process.env, input.home, input.hidden),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const collect =
    (source: string) =>
    (chunk: Buffer): void => {
      output = (output + chunk.toString()).slice(-20_000);
      appLog.write(source, chunk.toString());
    };
  child.stdout.on("data", collect("main"));
  child.stderr.on("data", collect("main!"));
  const exited = new Promise<void>((resolveExit) => child.once("exit", () => resolveExit()));
  const readLaunchDiagnostics = (): LaunchDiagnostics => ({
    stdout: "",
    stderr: output,
    exitCode: child.exitCode,
    signalCode: child.signalCode,
  });
  const deadline = Date.now() + LAUNCH_TIMEOUT_MS;
  try {
    const port = await waitForOwnPort("DevTools", {
      timeoutMs: LAUNCH_TIMEOUT_MS,
      readLaunchDiagnostics,
    });
    await waitForPage(port, {
      timeoutMs: Math.max(1, deadline - Date.now()),
      readLaunchDiagnostics,
    });
    const cdpUrl = `http://127.0.0.1:${port}`;
    const browser = await chromium.connectOverCDP(cdpUrl);
    const page = await appPage(browser);
    page.on("console", (message) => appLog.line(`renderer:${message.type()}`, message.text()));
    input.log(
      `app window open (pid ${String(child.pid)}, CDP ${cdpUrl}, log ${input.home.logPath})`,
    );
    return {
      home: input.home,
      cdpUrl,
      pid: child.pid,
      browser,
      page,
      exited,
      async close() {
        await browser.close();
        await stop(child);
        await appLog.close();
      },
    };
  } catch (error) {
    await stop(child);
    await appLog.close();
    throw new Error(`the desktop app did not start: ${input.redact(output.slice(-2_000))}`, {
      cause: error,
    });
  }
}

export async function writeHandle(
  app: RunningApp,
  layer: string,
  state: string | null,
): Promise<void> {
  await writeFile(
    app.home.handlePath,
    `${JSON.stringify(
      {
        layer,
        state,
        cdpUrl: app.cdpUrl,
        pid: app.pid ?? null,
        athleteHome: app.home.athleteHome,
        userData: app.home.userData,
        startedAt: new Date().toISOString(),
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
}

async function shellState(page: Page): Promise<string> {
  await page.waitForSelector("[data-shell]:not([data-shell='unknown'], [data-shell='opening'])", {
    timeout: LAUNCH_TIMEOUT_MS,
  });
  return (await page.getAttribute("[data-shell]", "data-shell")) ?? "unknown";
}

interface WriteResult {
  readonly status?: unknown;
  readonly reason?: unknown;
}

export async function connectTestAthlete(page: Page, athlete: TestAthlete): Promise<void> {
  const result = await athlete.withApiKey(
    async (apiKey) =>
      await page.evaluate(
        async (value) =>
          (await window.enduragentAuth.writeCredential({
            slot: "intervals-icu",
            value,
          })) as WriteResult,
        apiKey,
      ),
  );
  if (result.status !== "configured") {
    throw new Error(
      `the app refused the intervals.icu test key: ${String(result.status)} ${String(result.reason)}`,
    );
  }
}

export async function chooseClaude(page: Page): Promise<string> {
  const status = await page.evaluate(
    async () => (await window.enduragentAuth.claudeCliRecheck()).state,
  );
  if (status !== "ready") {
    throw new Error(
      status === "ready-api-key"
        ? "Claude Code is signed in with an API key, which bills per use; sign in with your Claude subscription (claude /login) and launch again"
        : `Claude Code is not ready (${status}); install it and run claude /login, then launch again`,
    );
  }
  const outcome = await page.evaluate(async () => {
    const configuration = await window.enduragentAuth.llmConfiguration();
    const claude = configuration.providers.find((entry) => entry.provider === "claude-cli");
    if (claude === undefined) return { status: "missing" as const, model: "" };
    const applied = await window.enduragentAuth.applyLlmSelection({
      catalogRevision: configuration.catalogRevision,
      provider: "claude-cli",
      model: claude.defaultModel,
      endpoint: { mode: "automatic" },
    });
    return { status: applied.status, model: claude.defaultModel };
  });
  if (outcome.status !== "configured") {
    throw new Error(`the app did not switch the coach to Claude Code: ${outcome.status}`);
  }
  return outcome.model;
}

export async function finishSetup(page: Page, log: (line: string) => void): Promise<void> {
  await page.reload();
  if ((await shellState(page)) === "gate") {
    const start = page.getByRole("button", { name: "Start coaching", exact: true });
    await start.waitFor({ state: "visible", timeout: LAUNCH_TIMEOUT_MS });
    const deadline = Date.now() + LAUNCH_TIMEOUT_MS;
    while (!(await start.isEnabled()) && Date.now() < deadline) {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    }
    await start.click();
  }
  await page.waitForSelector("[data-shell='app']", { timeout: LAUNCH_TIMEOUT_MS });
  log("Setup complete: Claude Code coach, intervals.icu test athlete");
}

const SYNC_TIMEOUT_MS = 10 * 60_000;

async function chipStatus(page: Page): Promise<string> {
  return (await page.getAttribute("[data-sync-chip]", "data-status")) ?? "missing";
}

async function waitForChip(
  page: Page,
  done: (status: string) => boolean,
  timeoutMs: number,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let status = await chipStatus(page);
  while (!done(status) && Date.now() < deadline) {
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
    status = await chipStatus(page);
  }
  return status;
}

export async function syncNow(page: Page, log: (line: string) => void): Promise<string> {
  await page.locator("[data-sync-chip]").waitFor({ state: "visible", timeout: LAUNCH_TIMEOUT_MS });
  let status = await waitForChip(page, (value) => value !== "loading", LAUNCH_TIMEOUT_MS);
  if (status !== "syncing") {
    await page.locator("[data-sync-chip] button").first().click();
    status = await waitForChip(page, (value) => value === "syncing", 15_000);
  }
  status = await waitForChip(
    page,
    (value) => value !== "syncing" && value !== "loading",
    SYNC_TIMEOUT_MS,
  );
  const headline = (await page.locator("[data-sync-chip] [data-sync-headline]").allTextContents())
    .join(" ")
    .trim();
  const detail = (await page.locator("[data-sync-chip] [data-sync-detail]").allTextContents())
    .join(" ")
    .trim();
  log(`sync finished: ${status} · ${headline}${detail.length > 0 ? ` · ${detail}` : ""}`);
  return status;
}

export async function openLiveApp(input: {
  readonly athlete: TestAthlete;
  readonly home: AppHome;
  readonly hidden: boolean;
  readonly sync: boolean;
  readonly log: (line: string) => void;
}): Promise<RunningApp> {
  const app = await startApp({ ...input, redact: (text) => input.athlete.redact(text) });
  try {
    const shell = await shellState(app.page);
    input.log(`first screen: ${shell}`);
    await connectTestAthlete(app.page, input.athlete);
    input.log("intervals.icu test athlete connected through the app's credential save");
    input.log(`coach: Claude Code (${await chooseClaude(app.page)})`);
    await finishSetup(app.page, input.log);
    if (input.sync) await syncNow(app.page, input.log);
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
