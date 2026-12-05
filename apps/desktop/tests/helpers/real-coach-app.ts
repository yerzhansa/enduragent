import { copyFile, cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test as base, type ElectronApplication, type Page } from "@playwright/test";
import { desktopFixtureLaunchArgs } from "./desktop-fixture-launch-args.js";
import { recordScreencast } from "./screencast.js";

const require = createRequire(import.meta.url);
const desktopRoot = resolve(import.meta.dirname, "../..");
const repoRoot = resolve(desktopRoot, "../..");
const RIDE = join(repoRoot, "packages/kernel-node/tests/fixtures/ingest/fallback-cycling.gpx");
const DEEPSEEK_KEY = `sk-${"0".repeat(32)}`;

export interface ModelRequest {
  readonly stream: boolean;
  readonly body: string;
}

export class StubModelProvider {
  readonly requests: ModelRequest[] = [];
  private readonly server: Server;

  constructor(reply: (body: string) => string) {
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
        this.requests.push({ stream: parsed.stream === true, body });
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
        response.write(chunk({ role: "assistant", content: reply(body) }, null));
        response.write(chunk({}, "stop"));
        response.end("data: [DONE]\n\n");
      });
    });
  }

  turnRequest(text: string): string {
    const found = this.requests.find((request) => request.stream && request.body.includes(text));
    if (found === undefined) throw new Error("no streamed model request carried that message");
    return found.body;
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

function isolatedEnvironment(
  athleteHome: string,
  userData: string,
  timezone: string,
): Record<string, string> {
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
    TZ: timezone,
  };
}

export interface RealCoachApp {
  readonly page: Page;
  readonly athleteHome: string;
  readonly provider: StubModelProvider;
  onboard(): Promise<void>;
}

export interface RealCoachAppOptions {
  readonly timezone: string;
  readonly reply: (body: string) => string;
  readonly prepareHome?: (athleteHome: string) => Promise<void>;
}

async function dropRideFile(page: Page, path: string): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const data = { items: [], files: [path], dragOperationsMask: 1 };
  try {
    for (const type of ["dragEnter", "dragOver", "drop"] as const) {
      await session.send("Input.dispatchDragEvent", { type, x: 400, y: 300, data });
    }
  } finally {
    await session.detach();
  }
}

async function onboard(page: Page, ride: string): Promise<void> {
  const shell = page.locator("[data-shell]");
  await expect(shell).toHaveAttribute("data-shell", "gate", { timeout: 45_000 });
  await dropRideFile(page, ride);
  await page.locator('[data-setup-trigger="ai"]').click();
  await page.locator('[data-setup-menu="ai"] [data-lane="api-key"]').click();
  const panel = page.locator('[data-setup-panel="api-key"]');
  await expect(panel).toBeVisible();
  await page.locator("#onboarding-llm-provider").click();
  await page.getByRole("option", { name: "DeepSeek", exact: true }).click();
  await page.locator('input[data-slot="deepseek"]').fill(DEEPSEEK_KEY);
  await panel.locator("button", { hasText: /^Save$/u }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator("[data-setup-readiness]")).toHaveText("2 of 2 required ready", {
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Start coaching", exact: true }).click();
  await expect(shell).toHaveAttribute("data-shell", "app");
  await expect(shell).toHaveAttribute("data-view", "chat");
}

export async function sendToCoach(page: Page, text: string): Promise<void> {
  const box = page.getByRole("combobox", { name: "Message your coach" });
  await box.click();
  await box.pressSequentially(text, { delay: 20 });
  await box.press("Enter");
}

export function realCoachAppTest(options: RealCoachAppOptions) {
  return base.extend<{ app: RealCoachApp }>({
    app: async ({ playwright }, use, testInfo) => {
      const temporaryRoot = await realpath(process.platform === "darwin" ? "/tmp" : tmpdir());
      const scratch = await mkdtemp(join(temporaryRoot, "enduragent-timeline-"));
      const athleteHome = join(scratch, "h");
      const userData = join(scratch, "u");
      await mkdir(join(athleteHome, "config"), { recursive: true, mode: 0o700 });
      await mkdir(userData, { recursive: true, mode: 0o700 });
      const ride = join(scratch, "first-ride.gpx");
      await copyFile(RIDE, ride);
      const provider = new StubModelProvider(options.reply);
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
          `  timezone: ${options.timezone}`,
          "",
        ].join("\n"),
        { mode: 0o600 },
      );
      await options.prepareHome?.(athleteHome);
      const messages: string[] = [];
      let application: ElectronApplication | undefined;
      let applicationProcess: ReturnType<ElectronApplication["process"]> | undefined;
      let stopScreencast: ((path: string) => Promise<void>) | undefined;
      try {
        application = await playwright._electron.launch({
          executablePath: require("electron") as string,
          args: [desktopRoot, ...desktopFixtureLaunchArgs(process.platform, process.env.CI)],
          cwd: desktopRoot,
          env: isolatedEnvironment(athleteHome, userData, options.timezone),
          colorScheme: "light",
          locale: "en-US",
          timezoneId: options.timezone,
          timeout: 45_000,
        });
        applicationProcess = application.process();
        applicationProcess.stderr?.on("data", (chunk: Buffer) => messages.push(chunk.toString()));
        const page = await application.firstWindow({ timeout: 45_000 });
        page.on("console", (message) =>
          messages.push(`renderer ${message.type()}: ${message.text()}\n`),
        );
        await page.setViewportSize({ width: 1280, height: 820 });
        await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
        await page.context().route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
        stopScreencast = await recordScreencast(page.context(), page, { testInfo });
        await use({ page, athleteHome, provider, onboard: () => onboard(page, ride) });
      } finally {
        await stopScreencast?.(testInfo.outputPath("video.webm")).catch(() => undefined);
        if (testInfo.status !== testInfo.expectedStatus) {
          await writeFile(testInfo.outputPath("desktop.log"), messages.join("\n")).catch(
            () => undefined,
          );
          await writeFile(
            testInfo.outputPath("model-requests.json"),
            JSON.stringify(provider.requests, null, 2),
          ).catch(() => undefined);
        }
        await application?.close().catch(() => undefined);
        if (applicationProcess !== undefined && applicationProcess.exitCode === null) {
          applicationProcess.kill("SIGKILL");
        }
        await provider.stop();
        if (testInfo.status !== testInfo.expectedStatus) {
          await cp(athleteHome, testInfo.outputPath("home"), { recursive: true }).catch(
            () => undefined,
          );
        }
        await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    },
  });
}
