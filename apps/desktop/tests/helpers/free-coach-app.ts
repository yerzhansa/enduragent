import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DEFAULT_MODELS } from "@enduragent/core";
import { expect, type ElectronApplication, type Page, type TestInfo } from "@playwright/test";
import { resolveElectronBinary } from "../../scripts/electron-binary.js";
import { killCoach, waitForNewCoach } from "./coach-process.js";
import { desktopFixtureLaunchArgs } from "./desktop-fixture-launch-args.js";
import {
  FREE_MODEL_A,
  FREE_MODEL_B,
  FREE_MODEL_C,
  FakeFreeCoachAccount,
  startFakeCreditsService,
  type FakeCreditsService,
} from "./fake-credits-service.js";
import {
  FREE_COACH_TEST_PRICES,
  startFakeOpenRouter,
  type FakeOpenRouter,
} from "./fake-openrouter.js";
import { guardedLaunchOptions, type NetworkGuard } from "./network-guard.js";
import { test as base } from "./network-guarded-test.js";
import { seedOpenRouterModelMetadata } from "./openrouter-model-metadata-seed.js";
import { startWorker, usageEventsEnv, type WorkerRecorder } from "./usage-events-worker.js";

const desktopRoot = resolve(import.meta.dirname, "../..");
export const ACCEPTANCE_GOOGLE_CLIENT_ID = "synthetic-client.apps.example.com";
export const FREE_COACH_MODELS = [
  DEFAULT_MODELS["enduragent-free"],
  FREE_MODEL_A,
  FREE_MODEL_B,
  FREE_MODEL_C,
] as const;

/** The fakes one Google account talks to: the Credits service, OpenRouter and the usage Worker. */
export interface FreeCoachFakes {
  readonly account: FakeFreeCoachAccount;
  readonly credits: FakeCreditsService;
  readonly openRouter: FakeOpenRouter;
  readonly worker: WorkerRecorder;
}

export interface FreeCoachDeviceOptions {
  readonly name?: string;
  /** The lane config.yaml starts with, keyless; its replies come from the fake's own-AI path. */
  readonly llm?: { readonly provider: string; readonly model: string };
  /** Set after the usage events settings, so a test can turn sending off (for example `CI=1`). */
  readonly env?: Readonly<Record<string, string>>;
}

export interface GoogleStep {
  readonly authorizeUrl: URL;
  readonly code: string;
}

export interface FreeCoachDesktop {
  readonly application: ElectronApplication;
  readonly page: Page;
  readonly athleteHome: string;
  readonly userData: string;
  readonly authorizeLog: string;
  authorizeUrls(): Promise<URL[]>;
  /** Every URL the app handed to the system browser, Google sign-in included. */
  openedExternalUrls(): Promise<string[]>;
  /** Waits for the next authorize URL, checks it, and answers it the way Google would. */
  answerGoogle(answer?: "code" | "access_denied"): Promise<GoogleStep>;
  /** Starts a Free Coach sign-in through the window bridge, without waiting for it to end. */
  startSignInFromBridge(): Promise<void>;
  restartCoachAndWindow(): Promise<Page>;
  relaunch(): Promise<Page>;
  close(): Promise<void>;
}

let googleCodes = 0;

export async function startFreeCoachFakes(): Promise<FreeCoachFakes> {
  const account = new FakeFreeCoachAccount();
  const [credits, openRouter, worker] = await Promise.all([
    startFakeCreditsService(account),
    startFakeOpenRouter(account),
    startWorker(),
  ]);
  return { account, credits, openRouter, worker };
}

export async function closeFreeCoachFakes(fakes: FreeCoachFakes): Promise<void> {
  await Promise.all([fakes.credits.close(), fakes.openRouter.close(), fakes.worker.close()]);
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
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_BASE_URL",
    "OPENROUTER_API_KEY",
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

function checkAuthorizeUrl(url: URL): void {
  expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
  expect(url.searchParams.get("client_id")).toBe(ACCEPTANCE_GOOGLE_CLIENT_ID);
  expect(url.searchParams.get("scope")).toBe("openid email");
  expect(url.searchParams.get("response_type")).toBe("code");
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url.searchParams.get("access_type")).toBeNull();
  const redirect = new URL(url.searchParams.get("redirect_uri") ?? "");
  expect(redirect.hostname).toBe("127.0.0.1");
  expect(redirect.pathname).toBe("/free-coach/callback");
}

/** Launches the built Electron app in acceptance mode against the fakes, with the guard on. */
export async function openFreeCoachDesktop(
  playwright: { readonly _electron: typeof import("@playwright/test")._electron },
  guard: NetworkGuard,
  fakes: FreeCoachFakes,
  testInfo: TestInfo,
  options: FreeCoachDeviceOptions = {},
): Promise<FreeCoachDesktop> {
  const name = options.name ?? "a";
  const temporaryRoot = await realpath(process.platform === "darwin" ? "/tmp" : tmpdir());
  const scratch = await mkdtemp(join(temporaryRoot, `enduragent-free-coach-${name}-`));
  const athleteHome = join(scratch, "h");
  const userData = join(scratch, "u");
  const configDir = join(athleteHome, "config");
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  await mkdir(userData, { recursive: true, mode: 0o700 });
  await writeFile(
    join(configDir, "config.yaml"),
    [
      "data_source: store",
      `data_dir: ${JSON.stringify(athleteHome)}`,
      "llm:",
      `  provider: ${options.llm?.provider ?? "deepseek"}`,
      `  model: ${JSON.stringify(options.llm?.model ?? "deepseek-v4-flash")}`,
      "  api_key: ''",
      `  base_url: ${JSON.stringify(fakes.openRouter.ownAiBaseUrl)}`,
      "intervals:",
      "  api_key: ''",
      "  athlete_id: '0'",
      "session:",
      "  timezone: UTC",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  await seedOpenRouterModelMetadata(
    configDir,
    [...FREE_COACH_MODELS, "openrouter/free"].map((modelId) => ({
      modelId,
      pricing: FREE_COACH_TEST_PRICES,
    })),
  );
  const authorizeLog = join(scratch, "google-authorize.log");
  const openRouterLog = join(scratch, "openrouter-authorize.log");
  await writeFile(authorizeLog, "", { mode: 0o600 });
  const environment = isolatedEnvironment(athleteHome, userData, {
    ...usageEventsEnv(fakes.worker),
    ENDURAGENT_ACCEPTANCE_CREDITS_ENDPOINT: fakes.credits.origin,
    ENDURAGENT_ACCEPTANCE_GOOGLE_CLIENT_ID: ACCEPTANCE_GOOGLE_CLIENT_ID,
    ENDURAGENT_ACCEPTANCE_GOOGLE_AUTHORIZE_LOG: authorizeLog,
    ENDURAGENT_ACCEPTANCE_FREE_COACH_OPENROUTER: fakes.openRouter.baseUrl,
    ENDURAGENT_ACCEPTANCE_OPENROUTER_AUTHORIZE_LOG: openRouterLog,
    OPENAI_BASE_URL: `${fakes.openRouter.ownAiBaseUrl}/v1`,
    ANTHROPIC_BASE_URL: `${fakes.openRouter.ownAiBaseUrl}/v1`,
    ...options.env,
  });
  const messages: string[] = [];
  let application: ElectronApplication | undefined;
  let applicationProcess: ReturnType<ElectronApplication["process"]> | undefined;
  let page: Page | undefined;
  let answered = 0;

  const launch = async (): Promise<Page> => {
    application = await playwright._electron.launch(
      guardedLaunchOptions(guard, {
        executablePath: resolveElectronBinary(),
        args: [desktopRoot, ...desktopFixtureLaunchArgs(process.platform, process.env.CI)],
        cwd: desktopRoot,
        env: environment,
        colorScheme: "light",
        locale: "en-US",
        timezoneId: "UTC",
        timeout: 45_000,
      }),
    );
    applicationProcess = application.process();
    applicationProcess.stderr?.on("data", (chunk: Buffer) => messages.push(chunk.toString()));
    await application.evaluate(({ shell }) => {
      const opened: string[] = [];
      Object.assign(globalThis, { openedExternalUrls: opened });
      shell.openExternal = async (url) => {
        opened.push(url);
      };
    });
    const window = await application.firstWindow({ timeout: 45_000 });
    window.on("console", (message) =>
      messages.push(`renderer ${message.type()}: ${message.text()}\n`),
    );
    await window.setViewportSize({ width: 1280, height: 820 });
    await window.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await window.context().route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
    await expect(window.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
      timeout: 45_000,
    });
    page = window;
    return window;
  };
  const close = async (): Promise<void> => {
    await application?.close().catch(() => undefined);
    if (applicationProcess !== undefined && applicationProcess.exitCode === null) {
      applicationProcess.kill("SIGKILL");
    }
    application = undefined;
  };
  const authorizeUrls = async (): Promise<URL[]> =>
    (await readFile(authorizeLog, "utf8").catch(() => ""))
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => new URL(line));

  await launch();
  return {
    get application() {
      if (application === undefined) throw new Error("The desktop app is not running.");
      return application;
    },
    get page() {
      if (page === undefined) throw new Error("The desktop app is not running.");
      return page;
    },
    athleteHome,
    userData,
    authorizeLog,
    authorizeUrls,
    async openedExternalUrls() {
      const shell =
        (await application?.evaluate(
          () => (globalThis as { openedExternalUrls?: string[] }).openedExternalUrls,
        )) ?? [];
      const logs = await Promise.all(
        [authorizeLog, openRouterLog].map((log) => readFile(log, "utf8").catch(() => "")),
      );
      return [...shell, ...logs.flatMap((text) => text.split("\n").filter((line) => line !== ""))];
    },
    async answerGoogle(answer = "code") {
      await expect
        .poll(async () => (await authorizeUrls()).length, { timeout: 20_000 })
        .toBeGreaterThan(answered);
      const urls = await authorizeUrls();
      answered = urls.length;
      const authorizeUrl = urls[urls.length - 1]!;
      checkAuthorizeUrl(authorizeUrl);
      const callback = new URL(authorizeUrl.searchParams.get("redirect_uri") ?? "");
      googleCodes += 1;
      const code = `synthetic-google-code-${googleCodes}`;
      if (answer === "code") callback.searchParams.set("code", code);
      else callback.searchParams.set("error", "access_denied");
      callback.searchParams.set("state", authorizeUrl.searchParams.get("state") ?? "");
      const response = await fetch(callback);
      await response.arrayBuffer();
      return { authorizeUrl, code };
    },
    async startSignInFromBridge() {
      await page?.evaluate(() => {
        const bridge = (globalThis as { enduragentAuth?: { freeCoachSignIn(): Promise<unknown> } })
          .enduragentAuth;
        if (bridge === undefined) throw new Error("the Free Coach bridge is missing");
        void bridge.freeCoachSignIn();
      });
    },
    async restartCoachAndWindow() {
      if (application === undefined || page === undefined) {
        throw new Error("The desktop app is not running.");
      }
      await waitForNewCoach(application, await killCoach(application));
      await page.reload();
      await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
        timeout: 45_000,
      });
      return page;
    },
    async relaunch() {
      await close();
      return launch();
    },
    async close() {
      if (testInfo.status !== testInfo.expectedStatus) {
        await writeFile(testInfo.outputPath(`desktop-${name}.log`), messages.join("")).catch(
          () => undefined,
        );
        await cp(athleteHome, testInfo.outputPath(`home-${name}`), { recursive: true }).catch(
          () => undefined,
        );
      }
      await close();
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

/**
 * `freeCoach` is computer A, launched first with no AI. `openDevice` starts another computer on
 * the same fake Google account. Every fake listens on 127.0.0.1 and the network guard verifies.
 */
export const test = base.extend<{
  fakes: FreeCoachFakes;
  freeCoach: FreeCoachDesktop;
  openDevice: (options?: FreeCoachDeviceOptions) => Promise<FreeCoachDesktop>;
}>({
  // oxlint-disable-next-line no-empty-pattern
  fakes: async ({}, use, testInfo) => {
    const fakes = await startFreeCoachFakes();
    try {
      await use(fakes);
    } finally {
      if (testInfo.status !== testInfo.expectedStatus) {
        await writeFile(
          testInfo.outputPath("fakes.json"),
          JSON.stringify(
            { credits: fakes.credits.requests, openRouter: fakes.openRouter.requests },
            null,
            2,
          ),
        ).catch(() => undefined);
      }
      await closeFreeCoachFakes(fakes);
    }
  },
  openDevice: async ({ playwright, networkGuard, fakes }, use, testInfo) => {
    const opened: FreeCoachDesktop[] = [];
    try {
      await use(async (options) => {
        const device = await openFreeCoachDesktop(
          playwright,
          networkGuard,
          fakes,
          testInfo,
          options,
        );
        opened.push(device);
        return device;
      });
    } finally {
      for (const device of opened.reverse()) await device.close();
    }
  },
  freeCoach: async ({ openDevice }, use) => {
    await use(await openDevice({ name: "a" }));
  },
});

export { expect };
