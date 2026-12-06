import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test as base, type ElectronApplication, type Page } from "@playwright/test";
import { desktopFixtureLaunchArgs } from "../../helpers/desktop-fixture-launch-args.js";
import { recordScreencast } from "../../helpers/screencast.js";

const require = createRequire(import.meta.url);
const desktopRoot = resolve(import.meta.dirname, "../../..");
const repoRoot = resolve(desktopRoot, "../..");
const RIDE = join(repoRoot, "packages/kernel-node/tests/fixtures/ingest/fallback-cycling.gpx");
const DEEPSEEK_KEY = `sk-${"0".repeat(32)}`;
export const DAY_MS = 86_400_000;

export interface SeededTurn {
  readonly at: Date;
  readonly athlete: string;
  readonly coach: string;
}

export interface CoachHistoryDesktop {
  readonly page: Page;
  readonly conversation: ReturnType<Page["getByRole"]>;
  shot(name: string): Promise<void>;
}

export interface SeededHistory {
  readonly turns: readonly SeededTurn[];
}

interface CoachHistoryOptions {
  readonly seededHistory: SeededHistory;
}

function modelReply(model: string, stream: boolean): string {
  const base = { id: "chatcmpl-synthetic", created: 902_000_000, model };
  if (!stream) {
    return JSON.stringify({
      ...base,
      object: "chat.completion",
      choices: [
        { index: 0, message: { role: "assistant", content: "null" }, finish_reason: "stop" },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 },
    });
  }
  const chunk = (delta: object, finishReason: string | null) =>
    `data: ${JSON.stringify({
      ...base,
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    })}\n\n`;
  return `${chunk({ role: "assistant", content: "Noted." }, null)}${chunk({}, "stop")}data: [DONE]\n\n`;
}

function startModelProvider(): Promise<{ readonly url: string; readonly server: Server }> {
  const server = createServer((request, response) => {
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
      const stream = parsed.stream === true;
      response.writeHead(200, {
        "content-type": stream ? "text/event-stream" : "application/json",
      });
      response.end(modelReply(parsed.model ?? "", stream));
    });
  });
  return new Promise((ready) =>
    server.listen(0, "127.0.0.1", () =>
      ready({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }),
    ),
  );
}

async function seedTranscript(athleteHome: string, turns: readonly SeededTurn[]): Promise<void> {
  const digest = createHash("sha256").update("desktop", "utf8").digest("hex");
  const directory = join(athleteHome, "transcripts");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lines = turns.map((turn, index) =>
    JSON.stringify({
      version: 1,
      kind: "turn-completed",
      chatId: "desktop",
      turnId: `turn-seed-${String(index + 1).padStart(4, "0")}`,
      completedAt: turn.at.toISOString(),
      athleteText: turn.athlete,
      coachText: turn.coach,
    }),
  );
  await writeFile(join(directory, `${digest}.jsonl`), `${lines.join("\n")}\n`, { mode: 0o600 });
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

async function finishSetup(page: Page, ride: string): Promise<void> {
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

export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

export function daysAgo(now: number, days: number, hour: number, minute = 0): Date {
  const today = new Date(now);
  return new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - days, hour, minute),
  );
}

export function fillerTurn(at: Date, index: number): SeededTurn {
  return {
    at,
    athlete: `Ride log ${index}: ninety minutes steady on the river road, legs fine, slept well.`,
    coach: `Log ${index} noted. Keep the next ride easy and eat something within an hour of finishing so the next session starts fresh.`,
  };
}

export const test = base.extend<{ coachHistory: CoachHistoryDesktop } & CoachHistoryOptions>({
  seededHistory: [{ turns: [] }, { option: true }],
  coachHistory: async ({ playwright, seededHistory }, use, testInfo) => {
    const temporaryRoot = await realpath(process.platform === "darwin" ? "/tmp" : tmpdir());
    const scratch = await mkdtemp(join(temporaryRoot, "enduragent-coach-history-"));
    const athleteHome = join(scratch, "h");
    const userData = join(scratch, "u");
    await mkdir(join(athleteHome, "config"), { recursive: true, mode: 0o700 });
    await mkdir(userData, { recursive: true, mode: 0o700 });
    const ride = join(scratch, "first-ride.gpx");
    await copyFile(RIDE, ride);
    await seedTranscript(athleteHome, seededHistory.turns);
    const provider = await startModelProvider();
    await writeFile(
      join(athleteHome, "config", "config.yaml"),
      [
        "data_source: store",
        `data_dir: ${JSON.stringify(athleteHome)}`,
        "llm:",
        "  provider: deepseek",
        "  model: deepseek-v4-flash",
        "  api_key: ''",
        `  base_url: ${JSON.stringify(provider.url)}`,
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
    let stopScreencast: ((path: string) => Promise<void>) | undefined;
    try {
      application = await playwright._electron.launch({
        executablePath: require("electron") as string,
        args: [desktopRoot, ...desktopFixtureLaunchArgs(process.platform, process.env.CI)],
        cwd: desktopRoot,
        env: isolatedEnvironment(athleteHome, userData),
        colorScheme: "light",
        locale: "en-US",
        timezoneId: "UTC",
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
      await finishSetup(page, ride);
      await use({
        page,
        conversation: page.getByRole("log", { name: "Coach conversation" }),
        shot: async (name) => {
          await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
        },
      });
    } finally {
      await stopScreencast?.(testInfo.outputPath("video.webm")).catch(() => undefined);
      if (testInfo.status !== testInfo.expectedStatus) {
        await writeFile(testInfo.outputPath("desktop.log"), messages.join("\n")).catch(
          () => undefined,
        );
      }
      await application?.close().catch(() => undefined);
      if (applicationProcess !== undefined && applicationProcess.exitCode === null) {
        applicationProcess.kill("SIGKILL");
      }
      provider.server.closeAllConnections();
      await new Promise<void>((closed) => provider.server.close(() => closed()));
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  },
});

export { expect };
