import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test as base, type ElectronApplication, type Page } from "@playwright/test";
import { desktopFixtureLaunchArgs } from "../../helpers/desktop-fixture-launch-args.js";
import { recordScreencast } from "../../helpers/screencast.js";
import { resolveElectronBinary } from "../../../scripts/electron-binary.js";
import {
  startWorker,
  usageEventsEnv,
  type CapturedUsageEvent,
} from "../../helpers/usage-events-worker.js";

const desktopRoot = resolve(import.meta.dirname, "../../..");
const repoRoot = resolve(desktopRoot, "../..");
const RIDE = join(repoRoot, "packages/kernel-node/tests/fixtures/ingest/fallback-cycling.gpx");
export const STUB_KEY = `sk-${"0".repeat(32)}`;
export const STUB_REPLY = "Noted.";
export const SECOND_STUB_KEY = `sk-${"1".repeat(32)}`;

export interface ModelRequest {
  readonly stream: boolean;
  readonly body: string;
  readonly rejected: boolean;
}

export interface OpenOnCoachDesktop {
  readonly page: Page;
  readonly modelRequests: readonly ModelRequest[];
  readonly usageEvents: readonly CapturedUsageEvent[];
  readonly authorizeLog: string;
  dropRide(): Promise<void>;
  shot(name: string): Promise<void>;
  relaunch(): Promise<Page>;
  holdReplies(): () => void;
  rejectKey(key: string): void;
  restartCoachAndWindow(): Promise<Page>;
}

interface ReplyGate {
  current: Promise<void> | null;
  readonly rejectedKeys: Set<string>;
}

const REJECTED_KEY_BODY = JSON.stringify({
  error: {
    message: "Authentication Fails, Your api key is invalid",
    type: "authentication_error",
    code: "invalid_request_error",
  },
});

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
  return `${chunk({ role: "assistant", content: STUB_REPLY }, null)}${chunk({}, "stop")}data: [DONE]\n\n`;
}

function startModelProvider(
  requests: ModelRequest[],
  gate: ReplyGate,
): Promise<{ readonly url: string; readonly server: Server }> {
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
      const key = request.headers.authorization?.replace(/^Bearer /u, "") ?? "";
      const rejected = gate.rejectedKeys.has(key);
      requests.push({ stream, body, rejected });
      if (rejected) {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(REJECTED_KEY_BODY);
        return;
      }
      void (stream ? (gate.current ?? Promise.resolve()) : Promise.resolve()).then(() => {
        response.writeHead(200, {
          "content-type": stream ? "text/event-stream" : "application/json",
        });
        response.end(modelReply(parsed.model ?? "", stream));
      });
    });
  });
  return new Promise((ready) =>
    server.listen(0, "127.0.0.1", () =>
      ready({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }),
    ),
  );
}

function isolatedEnvironment(
  athleteHome: string,
  userData: string,
  extra: Readonly<Record<string, string>>,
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
    TZ: "UTC",
    ...extra,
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

export const test = base.extend<{ openOnCoach: OpenOnCoachDesktop }>({
  openOnCoach: async ({ playwright }, use, testInfo) => {
    const temporaryRoot = await realpath(process.platform === "darwin" ? "/tmp" : tmpdir());
    const scratch = await mkdtemp(join(temporaryRoot, "enduragent-open-on-coach-"));
    const athleteHome = join(scratch, "h");
    const userData = join(scratch, "u");
    await mkdir(join(athleteHome, "config"), { recursive: true, mode: 0o700 });
    await mkdir(userData, { recursive: true, mode: 0o700 });
    const ride = join(scratch, "first-ride.gpx");
    await copyFile(RIDE, ride);
    const modelRequests: ModelRequest[] = [];
    const gate: ReplyGate = { current: null, rejectedKeys: new Set() };
    const provider = await startModelProvider(modelRequests, gate);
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
    const worker = await startWorker();
    const authorizeLog = join(scratch, "openrouter-authorize.log");
    const environment = isolatedEnvironment(athleteHome, userData, {
      ...usageEventsEnv(worker),
      ENDURAGENT_ACCEPTANCE_OPENROUTER_AUTHORIZE_LOG: authorizeLog,
    });
    const messages: string[] = [];
    let application: ElectronApplication | undefined;
    let applicationProcess: ReturnType<ElectronApplication["process"]> | undefined;
    let stopScreencast: ((path: string) => Promise<void>) | undefined;
    let page: Page | undefined;
    let launches = 0;
    const launch = async (): Promise<Page> => {
      launches += 1;
      application = await playwright._electron.launch({
        executablePath: resolveElectronBinary(),
        args: [desktopRoot, ...desktopFixtureLaunchArgs(process.platform, process.env.CI)],
        cwd: desktopRoot,
        env: environment,
        colorScheme: "light",
        locale: "en-US",
        timezoneId: "UTC",
        timeout: 45_000,
      });
      applicationProcess = application.process();
      applicationProcess.stderr?.on("data", (chunk: Buffer) => messages.push(chunk.toString()));
      const opened = await application.firstWindow({ timeout: 45_000 });
      opened.on("console", (message) =>
        messages.push(`renderer ${message.type()}: ${message.text()}\n`),
      );
      await opened.setViewportSize({ width: 1280, height: 820 });
      await opened.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await opened.context().route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
      const name = launches === 1 ? "video.webm" : `video-${launches}.webm`;
      const stop = await recordScreencast(opened.context(), opened, { testInfo });
      stopScreencast = (path) => stop(path.replace(/video\.webm$/u, name));
      await expect(opened.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
        timeout: 45_000,
      });
      page = opened;
      return opened;
    };
    const close = async (): Promise<void> => {
      await stopScreencast?.(testInfo.outputPath("video.webm")).catch(() => undefined);
      stopScreencast = undefined;
      await application?.close().catch(() => undefined);
      if (applicationProcess !== undefined && applicationProcess.exitCode === null) {
        applicationProcess.kill("SIGKILL");
      }
      application = undefined;
    };
    try {
      await launch();
      await use({
        get page() {
          if (page === undefined) throw new Error("The desktop app is not running.");
          return page;
        },
        modelRequests,
        usageEvents: worker.captured,
        authorizeLog,
        dropRide: () => dropRideFile(page!, ride),
        shot: async (name) => {
          await page?.screenshot({ path: testInfo.outputPath(`${name}.png`) });
        },
        holdReplies: () => {
          let release!: () => void;
          gate.current = new Promise<void>((resolve) => {
            release = resolve;
          });
          return () => {
            gate.current = null;
            release();
          };
        },
        rejectKey: (key) => {
          gate.rejectedKeys.add(key);
        },
        restartCoachAndWindow: async () => {
          if (application === undefined || page === undefined) {
            throw new Error("The desktop app is not running.");
          }
          const coach = await application.evaluate(
            ({ app }) =>
              app
                .getAppMetrics()
                .find((metric) => metric.type === "Utility" && metric.name === "enduragent serve")
                ?.pid,
          );
          if (coach === undefined) throw new Error("The coach process is not running.");
          process.kill(coach, "SIGKILL");
          await expect
            .poll(
              () =>
                application?.evaluate(
                  ({ app }, previous) =>
                    app
                      .getAppMetrics()
                      .some(
                        (metric) =>
                          metric.type === "Utility" &&
                          metric.name === "enduragent serve" &&
                          metric.pid !== previous,
                      ),
                  coach,
                ),
              { timeout: 30_000 },
            )
            .toBe(true);
          await page.reload();
          await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
            timeout: 45_000,
          });
          return page;
        },
        relaunch: async () => {
          await close();
          return launch();
        },
      });
    } finally {
      if (testInfo.status !== testInfo.expectedStatus) {
        await writeFile(testInfo.outputPath("desktop.log"), messages.join("\n")).catch(
          () => undefined,
        );
      }
      await close();
      provider.server.closeAllConnections();
      await new Promise<void>((closed) => provider.server.close(() => closed()));
      await worker.close();
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  },
});

export { expect };
