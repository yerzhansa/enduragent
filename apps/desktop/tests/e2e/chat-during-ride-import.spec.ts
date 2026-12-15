import { execFile } from "node:child_process";
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { guardedLaunchOptions } from "../helpers/network-guard.js";
import { test as base } from "../helpers/network-guarded-test.js";
import { connectApiKeyInCoach, expectOpenOnCoach } from "../helpers/coach-setup.js";
import { desktopFixtureLaunchArgs } from "../helpers/desktop-fixture-launch-args.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { recordScreencast } from "../helpers/screencast.js";
import { resolveElectronBinary } from "../../scripts/electron-binary.js";

const execFileAsync = promisify(execFile);
const desktopRoot = resolve(import.meta.dirname, "../..");
const repoRoot = resolve(desktopRoot, "../..");
const FIXTURES = join(repoRoot, "packages/kernel-node/tests/fixtures/ingest");
const DEEPSEEK_KEY = `sk-${"0".repeat(32)}`;
const QUESTION = "Can I ride tomorrow?";
const REPLY = "Yes, ride easy tomorrow: 45 minutes in zone 2.";
const DRAFT_SAVE_FAILURE = "Couldn’t reach the coach, so your message is still in the box.";
const CALL_TIMEOUT_MS = 30_000;

class StubModelProvider {
  private readonly server: Server;

  constructor() {
    this.server = createServer((request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => {
        body += chunk;
      });
      request.on("end", () => {
        const parsed = JSON.parse(body === "" ? "{}" : body) as {
          readonly model?: string;
          readonly stream?: boolean;
        };
        const model = parsed.model ?? "";
        if (parsed.stream !== true) {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(
            JSON.stringify({
              id: "chatcmpl-synthetic",
              object: "chat.completion",
              created: 902_000_000,
              model,
              choices: [
                {
                  index: 0,
                  message: { role: "assistant", content: "null" },
                  finish_reason: "stop",
                },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 },
            }),
          );
          return;
        }
        const chunk = (delta: object, finishReason: string | null) =>
          `data: ${JSON.stringify({
            id: "chatcmpl-synthetic",
            object: "chat.completion.chunk",
            created: 902_000_000,
            model,
            choices: [{ index: 0, delta, finish_reason: finishReason }],
          })}\n\n`;
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
        });
        response.write(chunk({ role: "assistant", content: REPLY }, null));
        response.write(chunk({}, "stop"));
        response.end("data: [DONE]\n\n");
      });
    });
  }

  async start(): Promise<string> {
    await new Promise<void>((ready) => this.server.listen(0, "127.0.0.1", ready));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((closed) => this.server.close(() => closed()));
  }
}

interface SlowRideFile {
  readonly path: string;
  finishArriving(): Promise<void>;
}

async function slowRideFile(directory: string): Promise<SlowRideFile> {
  const path = join(directory, "long-ride.tcx");
  await execFileAsync("mkfifo", [path]);
  const writer = await open(path, "r+");
  let arriving = true;
  return {
    path,
    async finishArriving() {
      if (!arriving) return;
      arriving = false;
      const bytes = await readFile(join(FIXTURES, "fallback-cycling.tcx"));
      const arrived = join(directory, "arrived.tcx");
      await writeFile(arrived, bytes);
      await rename(arrived, path);
      await writer.write(bytes);
      await writer.close();
    },
  };
}

function isolatedEnvironment(athleteHome: string, userData: string): Record<string, string> {
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  for (const key of [
    "ELECTRON_CLI_ARGS",
    "ELECTRON_RENDERER_URL",
    "ELECTRON_RUN_AS_NODE",
    "CLICOLOR_FORCE",
    "FORCE_COLOR",
    "NO_COLOR",
    "NODE_OPTIONS",
    "DEEPSEEK_API_KEY",
    "LLM_API_KEY",
    "LLM_PROVIDER",
    "LLM_MODEL",
    "LLM_BASE_URL",
  ]) {
    delete environment[key];
  }
  return {
    ...environment,
    ENDURAGENT_HOME: athleteHome,
    ENDURAGENT_DEVELOPMENT_USER_DATA: userData,
    ENDURAGENT_ACCEPTANCE_CREDENTIAL_BACKEND: "memory",
    ENDURAGENT_DISPOSABLE_SAFE_STORAGE_CONTEXT: "1",
    ENDURAGENT_ACCEPTANCE_HIDDEN: "1",
    ENDURAGENT_NO_USAGE_PING: "1",
    LANG: "en_US.UTF-8",
    TZ: "UTC",
  };
}

interface Desktop {
  readonly page: Page;
  readonly firstRide: string;
  readonly slowRide: SlowRideFile;
  readonly brokenRide: string;
  readonly notes: string;
}

const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ playwright, networkGuard }, use, testInfo) => {
    const temporaryRoot = await realpath(process.platform === "darwin" ? "/tmp" : tmpdir());
    const scratch = await mkdtemp(join(temporaryRoot, "enduragent-ride-import-"));
    const athleteHome = join(scratch, "h");
    const userData = join(scratch, "u");
    const rides = join(scratch, "rides");
    await mkdir(join(athleteHome, "config"), { recursive: true, mode: 0o700 });
    await mkdir(userData, { recursive: true, mode: 0o700 });
    await mkdir(rides);
    const firstRide = join(rides, "first-ride.gpx");
    await copyFile(join(FIXTURES, "fallback-cycling.gpx"), firstRide);
    const slowRide = await slowRideFile(rides);
    const brokenRide = join(rides, "broken-ride.gpx");
    await writeFile(brokenRide, "not a ride");
    const notes = join(rides, "notes.txt");
    await writeFile(notes, "synthetic chat attachment");
    const provider = new StubModelProvider();
    const providerUrl = await provider.start();
    await writeFile(
      join(athleteHome, "config", "config.yaml"),
      [
        "data_source: store",
        `data_dir: ${JSON.stringify(athleteHome)}`,
        "llm:",
        "  provider: deepseek",
        "  model: deepseek-v4-flash",
        "  api_key: ''",
        `  base_url: ${JSON.stringify(providerUrl)}`,
        "intervals:",
        "  api_key: ''",
        "  athlete_id: '0'",
        "session:",
        "  timezone: UTC",
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
    const messages: string[] = [];
    let application: ElectronApplication | undefined;
    let applicationProcess: ReturnType<ElectronApplication["process"]> | undefined;
    let page: Page | undefined;
    let stopScreencast: ((path: string) => Promise<void>) | undefined;
    try {
      application = await playwright._electron.launch(
        guardedLaunchOptions(networkGuard, {
          executablePath: resolveElectronBinary(),
          args: [desktopRoot, ...desktopFixtureLaunchArgs(process.platform, process.env.CI)],
          cwd: desktopRoot,
          env: isolatedEnvironment(athleteHome, userData),
          colorScheme: "light",
          locale: "en-US",
          timezoneId: "UTC",
          timeout: 45_000,
        }),
      );
      applicationProcess = application.process();
      applicationProcess.stderr?.on("data", (chunk: Buffer) => messages.push(chunk.toString()));
      page = await application.firstWindow({ timeout: 45_000 });
      page.on("console", (message) =>
        messages.push(`renderer ${message.type()}: ${message.text()}\n`),
      );
      await page.setViewportSize({ width: 1180, height: 820 });
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await page.context().route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
      stopScreencast = await recordScreencast(page.context(), page, { testInfo });
      await use({ page, firstRide, slowRide, brokenRide, notes });
    } finally {
      await slowRide.finishArriving().catch(() => undefined);
      await stopScreencast?.(testInfo.outputPath("video.webm")).catch(() => undefined);
      if (testInfo.status !== testInfo.expectedStatus) {
        await writeFile(testInfo.outputPath("desktop.log"), messages.join("\n")).catch(
          () => undefined,
        );
        await cp(join(athleteHome, "logs"), testInfo.outputPath("coach-logs"), {
          recursive: true,
        }).catch(() => undefined);
      }
      await application?.close().catch(() => undefined);
      if (applicationProcess !== undefined && applicationProcess.exitCode === null) {
        applicationProcess.kill("SIGKILL");
      }
      await provider.stop();
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  },
});

type DragEvents = { readonly dragenter: number; readonly drop: number };

async function dragEventsSeen(page: Page): Promise<DragEvents> {
  return page.evaluate(() => {
    const probe = window as unknown as { rideDragEvents?: { dragenter: number; drop: number } };
    if (probe.rideDragEvents === undefined) {
      const seen = { dragenter: 0, drop: 0 };
      probe.rideDragEvents = seen;
      window.addEventListener("dragenter", () => (seen.dragenter += 1), true);
      window.addEventListener("drop", () => (seen.drop += 1), true);
    }
    return { ...probe.rideDragEvents };
  });
}

async function dropRideFile(page: Page, path: string): Promise<void> {
  const before = await dragEventsSeen(page);
  for (const attempt of [1, 2]) {
    const session = await page.context().newCDPSession(page);
    const data = { items: [], files: [path], dragOperationsMask: 1 };
    try {
      for (const type of ["dragEnter", "dragOver", "drop"] as const) {
        await session.send("Input.dispatchDragEvent", { type, x: 400, y: 300, data });
      }
    } finally {
      await session.detach();
    }
    const delivered = await expect
      .poll(async () => (await dragEventsSeen(page)).drop, { timeout: 5_000 })
      .toBeGreaterThan(before.drop)
      .then(
        () => true,
        () => false,
      );
    if (delivered) return;
    const seen = await dragEventsSeen(page);
    const note = `attempt ${attempt}: dragenter ${seen.dragenter - before.dragenter}, drop 0`;
    test.info().annotations.push({ type: "synthetic drop lost", description: note });
    console.warn(`synthetic drop lost (${note})`);
  }
  throw new Error("the page never received the dropped ride");
}

async function navigate(page: Page, name: "Coach" | "Settings") {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name, exact: true })
    .click();
}

test.skip(process.platform === "win32", "the slow ride file is a named pipe");

test("the coach keeps answering while a long ride import reads its files", async ({
  desktop,
}, testInfo) => {
  test.setTimeout(240_000);
  const { page, firstRide, slowRide } = desktop;
  const shell = page.locator("[data-shell]");
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  await expectOpenOnCoach(page);
  await connectApiKeyInCoach(page, { provider: "DeepSeek", slot: "deepseek", key: DEEPSEEK_KEY });
  await navigate(page, "Settings");
  await dropRideFile(page, firstRide);
  const imported = page.getByText(
    "1 ride file imported and 0 ride files set aside. The coach can use your rides.",
  );
  await expect(imported, "the first ride gives Coach its training data").toBeVisible({
    timeout: 30_000,
  });
  await expect(shell).toHaveAttribute("data-shell", "app");

  await dropRideFile(page, slowRide.path);
  await expect(page.getByText("Importing ride files…")).toBeVisible();
  await expect(imported, "the first import's result gives way to the running import").toHaveCount(
    0,
  );
  await page.getByText("Importing ride files…").scrollIntoViewIfNeeded();
  await page.waitForTimeout(1_500);
  await shot("01-import-running");

  await navigate(page, "Coach");
  const { box, notice, log } = newChatPage(page);
  await box.click();
  await box.pressSequentially(QUESTION, { delay: 40 });
  await page.waitForTimeout(CALL_TIMEOUT_MS + 6_000);
  await shot("02-typed-during-import");
  await expect(
    page.getByText(DRAFT_SAVE_FAILURE),
    "36 s after typing during a long ride import, the chat says the coach can't be reached",
  ).toHaveCount(0);
  await expect(notice, "no notice says the coach can't be reached").toHaveCount(0);

  await box.press("Enter");
  await expect(
    log.getByText(REPLY, { exact: true }),
    "the coach answers a message sent while the ride import still reads its files",
  ).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1_500);
  await shot("03-answered-during-import");
  await navigate(page, "Settings");
  await expect(
    page.getByText("Importing ride files…"),
    "the ride import is still reading its files after the coach answered",
  ).toBeVisible();

  await slowRide.finishArriving();
  await navigate(page, "Settings");
  await expect(
    page.getByText(
      "1 ride file imported and 0 ride files set aside. The coach can use your rides.",
    ),
    "the ride import finishes once its file has arrived",
  ).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_500);
  await shot("04-import-finished");
});

test("a ride dropped while another ride import runs is imported right after it", async ({
  desktop,
}) => {
  const { page, slowRide, brokenRide } = desktop;
  const settings = page.getByRole("region", { name: "Settings" });

  await expectOpenOnCoach(page);
  await navigate(page, "Settings");
  await dropRideFile(page, slowRide.path);
  await expect(settings.getByText("Importing ride files…")).toBeVisible();
  await dropRideFile(page, brokenRide);
  await slowRide.finishArriving();

  await expect(
    settings.getByText(
      "1 ride file imported and 1 ride file set aside. The coach can use your rides.",
    ),
    "the ride dropped during the first import is imported after it, in the same line",
  ).toBeVisible({ timeout: 30_000 });
});

test("a ride import that fails while another drop waits is shown with the next import", async ({
  desktop,
}) => {
  const { page, firstRide, slowRide, brokenRide } = desktop;
  const settings = page.getByRole("region", { name: "Settings" });

  await expectOpenOnCoach(page);
  await navigate(page, "Settings");
  await dropRideFile(page, slowRide.path);
  await expect(settings.getByText("Importing ride files…")).toBeVisible();
  await dropRideFile(page, brokenRide);
  await dropRideFile(page, firstRide);
  await slowRide.finishArriving();

  await expect(
    settings.getByText(
      "2 ride files imported and 1 ride file set aside. The coach can use your rides.",
    ),
    "one line shows the broken ride set aside and the rides imported before and after it",
  ).toBeVisible({ timeout: 30_000 });
});

test("rides dropped around a non-ride file during an import are still imported", async ({
  desktop,
}) => {
  const { page, firstRide, slowRide, brokenRide, notes } = desktop;
  const settings = page.getByRole("region", { name: "Settings" });

  await expectOpenOnCoach(page);
  await navigate(page, "Settings");
  await dropRideFile(page, slowRide.path);
  await expect(settings.getByText("Importing ride files…")).toBeVisible();
  await dropRideFile(page, firstRide);
  await dropRideFile(page, notes);
  await dropRideFile(page, brokenRide);
  await slowRide.finishArriving();

  await expect(
    settings.getByText(
      "2 ride files imported and 2 ride files set aside. The coach can use your rides.",
    ),
    "the rides around the non-ride file are imported, and both other files are set aside",
  ).toBeVisible({ timeout: 30_000 });
});
