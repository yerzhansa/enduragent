import { copyFile, cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test as base, type ElectronApplication, type Page } from "@playwright/test";
import {
  coachSetupCard,
  connectApiKeyForNewChat,
  connectApiKeyInCoach,
  expectOpenOnCoach,
  onboardWithApiKeyAndRide,
  type ApiKeyEntry,
} from "./coach-setup.js";
import { desktopFixtureLaunchArgs } from "./desktop-fixture-launch-args.js";
import { recordScreencast } from "./screencast.js";
import { resolveElectronBinary } from "../../scripts/electron-binary.js";

const desktopRoot = resolve(import.meta.dirname, "../..");
const repoRoot = resolve(desktopRoot, "../..");
const RIDE = join(repoRoot, "packages/kernel-node/tests/fixtures/ingest/fallback-cycling.gpx");
const DEEPSEEK_KEY = `sk-${"0".repeat(32)}`;

export interface ModelRequest {
  readonly stream: boolean;
  readonly body: string;
}

export interface StubToolCall {
  readonly name: string;
  readonly arguments: unknown;
}

export type StubReply =
  | string
  | { readonly toolCalls: readonly StubToolCall[]; readonly after?: Promise<void> }
  | {
      readonly stallAfter: string;
      readonly rest?: Promise<string>;
      readonly inputTokens?: number;
    };

export class StubModelProvider {
  readonly requests: ModelRequest[] = [];
  private readonly server: Server;

  constructor(reply: (body: string) => StubReply) {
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
        const chunk = (delta: object, finishReason: string | null, usage?: object) =>
          `data: ${JSON.stringify({
            id: "chatcmpl-synthetic",
            object: "chat.completion.chunk",
            created: 902_000_000,
            model,
            choices: [{ index: 0, delta, finish_reason: finishReason }],
            ...(usage === undefined ? {} : { usage }),
          })}\n\n`;
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
        });
        const answer = reply(body);
        if (typeof answer !== "string" && "toolCalls" in answer) {
          const tool_calls = answer.toolCalls.map((call, index) => ({
            index,
            id: `call-${String(this.requests.length)}-${String(index)}`,
            type: "function",
            function: { name: call.name, arguments: JSON.stringify(call.arguments) },
          }));
          void (answer.after ?? Promise.resolve()).then(() => {
            response.write(chunk({ role: "assistant", content: null, tool_calls }, null));
            response.write(chunk({}, "tool_calls"));
            response.end("data: [DONE]\n\n");
          });
          return;
        }
        const content = typeof answer === "string" ? answer : answer.stallAfter;
        response.write(chunk({ role: "assistant", content }, null));
        const finish = (rest: string): void => {
          if (rest !== "") response.write(chunk({ content: rest }, null));
          const tokens = typeof answer === "string" ? undefined : answer.inputTokens;
          response.write(
            chunk(
              {},
              "stop",
              tokens === undefined
                ? undefined
                : { prompt_tokens: tokens, completion_tokens: 1, total_tokens: tokens + 1 },
            ),
          );
          response.end("data: [DONE]\n\n");
        };
        if (typeof answer === "string") finish("");
        else void answer.rest?.then(finish);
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
  readonly application: ElectronApplication;
  readonly page: Page;
  readonly athleteHome: string;
  readonly provider: StubModelProvider;
  onboard(): Promise<void>;
  relaunch(): Promise<Page>;
}

export interface RealCoachAppOptions {
  readonly timezone: string;
  readonly newChat?: true;
  readonly reply: (body: string) => StubReply;
  readonly prepareHome?: (athleteHome: string) => Promise<void>;
  readonly launch?: () => {
    readonly environment: Record<string, string>;
    readonly nodeArguments: readonly string[];
  };
}

const DEEPSEEK: ApiKeyEntry = { provider: "DeepSeek", slot: "deepseek", key: DEEPSEEK_KEY };

async function onboard(page: Page, ride: string, newChat: boolean): Promise<void> {
  if (newChat) await connectApiKeyForNewChat(page, DEEPSEEK);
  else await onboardWithApiKeyAndRide(page, DEEPSEEK, ride);
}

async function reenterForgottenModelKey(page: Page, newChat: boolean): Promise<void> {
  if (newChat) {
    await connectApiKeyForNewChat(page, DEEPSEEK);
    return;
  }
  await expectOpenOnCoach(page);
  const card = coachSetupCard(page);
  await expect(card.locator('[data-setup-row="ai"]')).toBeVisible({ timeout: 45_000 });
  await expect(
    card.locator('[data-setup-row="training"]'),
    "the saved rides survive the relaunch, so only the AI is asked for",
  ).toHaveCount(0);
  await connectApiKeyInCoach(page, DEEPSEEK);
  await expect(card).toHaveCount(0);
  const shell = page.locator("[data-shell]");
  await expect(shell).toHaveAttribute("data-shell", "app");
  await expect(shell).toHaveAttribute("data-view", "chat");
}

export async function sendToCoach(page: Page, text: string): Promise<void> {
  const box = page.getByLabel("Message your coach", { exact: true });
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
      const newChat = options.newChat === true;
      const messages: string[] = [];
      let launches = 0;
      let page: Page | undefined;
      let application: ElectronApplication | undefined;
      let applicationProcess: ReturnType<ElectronApplication["process"]> | undefined;
      let stopScreencast: ((path: string) => Promise<void>) | undefined;
      const videoPath = () =>
        testInfo.outputPath(launches === 1 ? "video.webm" : `video-${launches}.webm`);
      const launch = async (): Promise<Page> => {
        launches += 1;
        const extra = options.launch?.();
        application = await playwright._electron.launch({
          executablePath: resolveElectronBinary(),
          args: [
            ...(extra?.nodeArguments ?? []),
            desktopRoot,
            ...desktopFixtureLaunchArgs(process.platform, process.env.CI),
          ],
          cwd: desktopRoot,
          env: {
            ...isolatedEnvironment(athleteHome, userData, options.timezone),
            ...(newChat ? { ENDURAGENT_NEW_CHAT: "1" } : {}),
            ...extra?.environment,
          },
          colorScheme: "light",
          locale: "en-US",
          timezoneId: options.timezone,
          timeout: 45_000,
        });
        applicationProcess = application.process();
        applicationProcess.stderr?.on("data", (chunk: Buffer) => messages.push(chunk.toString()));
        const window = await application.firstWindow({ timeout: 45_000 });
        window.on("console", (message) =>
          messages.push(`renderer ${message.type()}: ${message.text()}\n`),
        );
        await window.setViewportSize({ width: 1280, height: 820 });
        await window.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
        await window.context().route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
        stopScreencast = await recordScreencast(window.context(), window, { testInfo });
        page = window;
        return window;
      };
      const close = async (): Promise<void> => {
        await stopScreencast?.(videoPath()).catch(() => undefined);
        stopScreencast = undefined;
        await application?.close().catch(() => undefined);
        if (applicationProcess !== undefined && applicationProcess.exitCode === null) {
          applicationProcess.kill("SIGKILL");
        }
        application = undefined;
        applicationProcess = undefined;
      };
      try {
        const first = await launch();
        await use({
          get application() {
            if (application === undefined) throw new Error("the desktop app is not running");
            return application;
          },
          get page() {
            if (page === undefined) throw new Error("the desktop app is not running");
            return page;
          },
          athleteHome,
          provider,
          onboard: () => onboard(first, ride, newChat),
          relaunch: async () => {
            await close();
            const window = await launch();
            await reenterForgottenModelKey(window, newChat);
            return window;
          },
        });
      } finally {
        if (testInfo.status !== testInfo.expectedStatus) {
          await writeFile(testInfo.outputPath("desktop.log"), messages.join("\n")).catch(
            () => undefined,
          );
          await writeFile(
            testInfo.outputPath("model-requests.json"),
            JSON.stringify(provider.requests, null, 2),
          ).catch(() => undefined);
        }
        await close();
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
