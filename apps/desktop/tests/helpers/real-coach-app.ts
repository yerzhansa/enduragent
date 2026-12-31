import type { ChildProcess } from "node:child_process";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type ElectronApplication, type Page, type TestInfo } from "@playwright/test";
import { guardedLaunchOptions } from "./network-guard.js";
import { test as base } from "./network-guarded-test.js";
import { bounded } from "./bounded.js";
import { connectApiKeyForNewChat, type ApiKeyEntry } from "./coach-setup.js";
import { desktopFixtureLaunchArgs } from "./desktop-fixture-launch-args.js";
import { recordScreencast } from "./screencast.js";
import { resolveElectronBinary } from "../../scripts/electron-binary.js";

const desktopRoot = resolve(import.meta.dirname, "../..");
const FAKE_END_CLOSE_LIMIT_MS = 20_000;
const KILL_LIMIT_MS = 5_000;
const CLEAN_UP_MS = 30_000;
const NO_TEST_LIMIT_MS = 24 * 60 * 60_000;
const DEEPSEEK_KEY = `sk-${"0".repeat(32)}`;

export interface ModelRequest {
  readonly stream: boolean;
  readonly body: string;
}

export interface StubToolCall {
  readonly name: string;
  readonly arguments: unknown;
}

export type StubEnding =
  | "closed-without-a-reason"
  | "connection-dropped"
  | "reply-limit"
  | "end-mark-without-a-reason";

export type StubReply =
  | string
  | { readonly text: string; readonly ending: StubEnding }
  | { readonly status: number; readonly message: string }
  | { readonly errorPage: string }
  | {
      readonly toolCalls: readonly StubToolCall[];
      readonly text?: string;
      readonly after?: Promise<void>;
    }
  | {
      readonly stallAfter: string;
      readonly rest?: Promise<string>;
      readonly inputTokens?: number;
    };

export class StubModelProvider {
  readonly requests: ModelRequest[] = [];
  private readonly server: Server;

  constructor(reply: (body: string) => StubReply, completion: () => string = () => "null") {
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
                  message: { role: "assistant", content: completion() },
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
        const answer = reply(body);
        if (typeof answer !== "string" && "status" in answer) {
          response.writeHead(answer.status, { "content-type": "application/json" });
          response.end(JSON.stringify({ error: { message: answer.message } }));
          return;
        }
        if (typeof answer !== "string" && "errorPage" in answer) {
          response.writeHead(200, { "content-type": "text/html" }).end(answer.errorPage);
          return;
        }
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
        });
        if (typeof answer !== "string" && "ending" in answer) {
          response.write(chunk({ role: "assistant", content: answer.text }, null), () => {
            if (answer.ending === "connection-dropped") setTimeout(() => response.destroy(), 100);
          });
          if (answer.ending === "reply-limit") response.write(chunk({}, "length"));
          if (answer.ending === "end-mark-without-a-reason" || answer.ending === "reply-limit")
            response.end("data: [DONE]\n\n");
          if (answer.ending === "closed-without-a-reason") response.end();
          return;
        }
        if (typeof answer !== "string" && "toolCalls" in answer) {
          const tool_calls = answer.toolCalls.map((call, index) => ({
            index,
            id: `call-${String(this.requests.length)}-${String(index)}`,
            type: "function",
            function: { name: call.name, arguments: JSON.stringify(call.arguments) },
          }));
          const content = answer.text ?? null;
          void (answer.after ?? Promise.resolve()).then(() => {
            response.write(chunk({ role: "assistant", content, tool_calls }, null));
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
  readonly reply: (body: string) => StubReply;
  readonly completion?: () => string;
  readonly prepareHome?: (athleteHome: string) => Promise<void>;
  readonly appEndIsFake?: boolean;
  readonly launch?: () => {
    readonly environment: Record<string, string>;
    readonly nodeArguments: readonly string[];
    readonly appRoot?: string;
  };
}

const DEEPSEEK: ApiKeyEntry = { provider: "DeepSeek", slot: "deepseek", key: DEEPSEEK_KEY };

export async function sendToCoach(page: Page, text: string): Promise<void> {
  const box = page.getByLabel("Message your coach", { exact: true });
  await box.click();
  await box.pressSequentially(text, { delay: 20 });
  await box.press("Enter");
}

function killWithHelpers(app: ChildProcess): void {
  if (app.pid === undefined) return;
  try {
    process.kill(process.platform === "win32" ? app.pid : -app.pid, "SIGKILL");
  } catch {
    app.kill("SIGKILL");
  }
}

function teardownLimit({ project, timeout }: TestInfo): number {
  if (project.timeout === 0 || timeout === 0) return NO_TEST_LIMIT_MS;
  return Math.max(project.timeout, timeout);
}

export function realCoachAppTest(options: RealCoachAppOptions) {
  return base.extend<{ app: RealCoachApp }>({
    app: async ({ playwright, networkGuard }, use, testInfo) => {
      const temporaryRoot = await realpath(process.platform === "darwin" ? "/tmp" : tmpdir());
      const scratch = await mkdtemp(join(temporaryRoot, "enduragent-timeline-"));
      const athleteHome = join(scratch, "h");
      const userData = join(scratch, "u");
      await mkdir(join(athleteHome, "config"), { recursive: true, mode: 0o700 });
      await mkdir(userData, { recursive: true, mode: 0o700 });
      const provider = new StubModelProvider(options.reply, options.completion);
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
      let launches = 0;
      let testIsOver = false;
      let page: Page | undefined;
      let application: ElectronApplication | undefined;
      let applicationProcess: ChildProcess | undefined;
      let ended: Promise<void> | undefined;
      let stopScreencast: ((path: string) => Promise<void>) | undefined;
      const videoPath = () =>
        testInfo.outputPath(launches === 1 ? "video.webm" : `video-${launches}.webm`);
      const launch = async (): Promise<Page> => {
        if (testIsOver) throw new Error("the test is over, so the app does not start again");
        launches += 1;
        const extra = options.launch?.();
        application = await playwright._electron.launch(
          guardedLaunchOptions(networkGuard, {
            executablePath: resolveElectronBinary(),
            args: [
              ...(extra?.nodeArguments ?? []),
              extra?.appRoot ?? desktopRoot,
              ...desktopFixtureLaunchArgs(process.platform, process.env.CI),
            ],
            cwd: desktopRoot,
            env: {
              ...isolatedEnvironment(athleteHome, userData, options.timezone),
              ...extra?.environment,
            },
            colorScheme: "light",
            locale: "en-US",
            timezoneId: options.timezone,
            timeout: 45_000,
          }),
        );
        const child = application.process();
        applicationProcess = child;
        ended = new Promise((resolve) => child.once("close", () => resolve()));
        child.stderr?.on("data", (chunk: Buffer) => messages.push(chunk.toString()));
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
      const close = async (testLimitMs: number): Promise<void> => {
        await stopScreencast?.(videoPath()).catch(() => undefined);
        stopScreencast = undefined;
        const quit = application?.close().catch(() => undefined);
        const limitMs = options.appEndIsFake ? FAKE_END_CLOSE_LIMIT_MS : testLimitMs;
        const closed = await bounded(Promise.all([quit, ended]), limitMs);
        if (!closed && applicationProcess !== undefined && ended !== undefined) {
          killWithHelpers(applicationProcess);
          if (!(await bounded(ended, KILL_LIMIT_MS))) {
            process.stderr.write("a program that the app started is still running\n");
          }
        }
        application = undefined;
        applicationProcess = undefined;
        ended = undefined;
        if (closed) return;
        const failure = `the app did not close in ${limitMs} ms and was killed`;
        if (!options.appEndIsFake) throw new Error(failure);
        process.stderr.write(`${failure}\n`);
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
          onboard: () => connectApiKeyForNewChat(first, DEEPSEEK),
          relaunch: async () => {
            await close(teardownLimit(testInfo));
            const window = await launch();
            await connectApiKeyForNewChat(window, DEEPSEEK);
            return window;
          },
        });
      } finally {
        testIsOver = true;
        const testLimitMs = teardownLimit(testInfo);
        testInfo.setTimeout(testLimitMs + CLEAN_UP_MS);
        if (testInfo.status !== testInfo.expectedStatus) {
          await writeFile(testInfo.outputPath("desktop.log"), messages.join("\n")).catch(
            () => undefined,
          );
          await writeFile(
            testInfo.outputPath("model-requests.json"),
            JSON.stringify(provider.requests, null, 2),
          ).catch(() => undefined);
        }
        try {
          await close(testLimitMs);
        } finally {
          await provider.stop();
          if (testInfo.status !== testInfo.expectedStatus) {
            await cp(athleteHome, testInfo.outputPath("home"), { recursive: true }).catch(
              () => undefined,
            );
          }
          await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        }
      }
    },
  });
}
