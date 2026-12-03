import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import type { PlaywrightWorkerArgs } from "@playwright/test";
import { launchDesktopFixture, type RunningDesktopFixture } from "../helpers/desktop-fixture.js";
import { chatRpcDefault, type ChatRpcRequest } from "../helpers/hidden-chat-app.js";
import { recordScreencast } from "../helpers/screencast.js";
import {
  previewFromSentryEvent,
  sentryFixtureEvent,
  startSentryFixture,
  type SentryFixture,
  type SentryFixturePreview,
} from "../helpers/sentry-fixture.js";

const TOKEN = "crash-reports-on-click-e2e-0123456789abcde_";
const KEY = "0123456789abcdef0123456789abcdef";
const ATHLETE_WORDS = "my legs felt heavy on the 4x8 threshold ride";

interface Scenario {
  readonly fixture: RunningDesktopFixture;
  readonly sentry: SentryFixture;
  browser: Browser;
  page: Page;
}

async function connect(
  playwright: PlaywrightWorkerArgs["playwright"],
  fixture: RunningDesktopFixture,
): Promise<{ readonly browser: Browser; readonly page: Page }> {
  const browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
  const context = browser.contexts()[0];
  if (context === undefined) throw new Error("Playwright did not find the Electron context");
  const page = context.pages().find((candidate) => candidate.url().startsWith("enduragent://app/"));
  if (page === undefined) throw new Error("Playwright did not find the Electron renderer");
  await context.route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
  await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
    timeout: 30_000,
  });
  return { browser, page };
}

async function open(
  playwright: PlaywrightWorkerArgs["playwright"],
  options: { readonly sentryAddress: boolean } = { sentryAddress: true },
): Promise<Scenario> {
  const sentry = await startSentryFixture();
  const fixture = await launchDesktopFixture({
    script: { onRequest: (request) => chatRpcDefault(request as ChatRpcRequest) },
    token: TOKEN,
    width: 1180,
    height: 820,
    colorScheme: "light",
    reducedMotion: true,
    hidden: true,
    inspectMain: true,
    routeChatAttachmentComposer: true,
    extraEnv: {
      ...(options.sentryAddress ? { ENDURAGENT_ACCEPTANCE_SENTRY_DSN: sentry.dsn(KEY) } : {}),
      DO_NOT_TRACK: "1",
      ENDURAGENT_TELEMETRY: "0",
      LANG: "en_US.UTF-8",
      TZ: "UTC",
    },
  });
  return { fixture, sentry, ...(await connect(playwright, fixture)) };
}

async function relaunch(
  playwright: PlaywrightWorkerArgs["playwright"],
  scenario: Scenario,
  beforeLaunch?: () => void,
): Promise<void> {
  await scenario.browser.close();
  await scenario.fixture.relaunch(beforeLaunch);
  Object.assign(scenario, await connect(playwright, scenario.fixture));
}

async function close(scenario: Scenario | undefined): Promise<void> {
  await scenario?.browser.close().catch(() => undefined);
  await scenario?.fixture.close().catch(() => undefined);
  await scenario?.sentry.close().catch(() => undefined);
}

async function settleNetwork(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 1_500));
}

async function expectUsable(locator: Locator): Promise<void> {
  await expect(locator).toBeVisible();
  await expect(locator).toBeInViewport();
  await expect(locator).toBeEnabled();
  await locator.click({ trial: true });
}

async function shownPreview(region: Locator): Promise<Omit<SentryFixturePreview, "kind" | "time">> {
  const field = (name: string) => region.locator(`[data-crash-field="${name}"]`);
  const where = field("where");
  return {
    errorType: (await field("errorType").textContent()) ?? "",
    where: (await where.count()) === 0 ? "" : ((await where.textContent()) ?? ""),
    appVersion: (await field("appVersion").textContent()) ?? "",
    os: (await field("os").textContent()) ?? "",
  };
}

function withoutKindAndTime(
  preview: SentryFixturePreview,
): Omit<SentryFixturePreview, "kind" | "time"> {
  return {
    errorType: preview.errorType,
    where: preview.where,
    appVersion: preview.appVersion,
    os: preview.os,
  };
}

async function poisonChatState(page: Page): Promise<number> {
  return page.evaluate((message) => {
    const composer = document.querySelector('[role="combobox"]');
    if (composer === null) throw new Error("the composer is missing");
    const fiberKey = Object.keys(composer).find((key) => key.startsWith("__reactFiber$"));
    if (fiberKey === undefined) throw new Error("the composer has no React fiber");
    const poison = new Proxy(
      {},
      {
        get() {
          throw new TypeError(message);
        },
      },
    );
    interface Hook {
      readonly next: Hook | null;
      readonly queue: { readonly dispatch?: (value: unknown) => void } | null;
    }
    interface ComponentType {
      readonly getDerivedStateFromError?: unknown;
      readonly prototype?: { readonly isReactComponent?: unknown };
    }
    interface Fiber {
      readonly type: unknown;
      readonly memoizedState: unknown;
      readonly return: Fiber | null;
    }
    const componentType = (type: unknown): ComponentType | undefined =>
      typeof type === "function" ? (type as ComponentType) : undefined;
    let fiber: Fiber | null = (composer as unknown as Record<string, Fiber>)[fiberKey] ?? null;
    let poisoned = 0;
    while (fiber !== null) {
      const type = componentType(fiber.type);
      if (type?.getDerivedStateFromError !== undefined) break;
      if (type !== undefined && type.prototype?.isReactComponent === undefined) {
        for (let hook = fiber.memoizedState as Hook | null; hook !== null; hook = hook.next) {
          if (typeof hook.queue?.dispatch === "function") {
            hook.queue.dispatch(poison);
            poisoned += 1;
          }
        }
      }
      fiber = fiber.return;
    }
    return poisoned;
  }, ATHLETE_WORDS);
}

test.describe("crash reports are sent only on the athlete's click", () => {
  test.describe.configure({ timeout: 180_000 });

  test("board 3: a broken window shows the error page and sends exactly its preview on Send", async ({
    playwright,
  }, testInfo) => {
    let scenario: Scenario | undefined;
    try {
      scenario = await open(playwright);
      const stopRecording = await recordScreencast(scenario.page.context(), scenario.page, {
        testInfo: { retry: testInfo.retry },
      });
      const { page, sentry } = scenario;
      await expect(page.getByRole("combobox", { name: "Message your coach" })).toBeVisible();

      await page.evaluate((message) => {
        void Promise.reject(new Error(message));
        setTimeout(() => {
          throw new Error(message);
        }, 0);
      }, ATHLETE_WORDS);
      await settleNetwork();
      await expect(page.locator("[data-crash-page]")).toHaveCount(0);
      await expect(page.getByRole("combobox", { name: "Message your coach" })).toBeVisible();
      expect(sentry.requests, "a renderer rejection or window error sent something").toEqual([]);

      expect(await poisonChatState(page)).toBeGreaterThan(0);
      await expect(page.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
      await expect(page.locator("[data-crash-page]")).toHaveAttribute("data-crash-page", "idle");
      await expectUsable(page.getByRole("button", { name: "Restart Enduragent" }));
      const send = page.getByRole("button", { name: "Send crash report" });
      await expectUsable(send);
      await expect(
        page.getByText("Nothing is sent unless you click Send crash report."),
      ).toBeVisible();
      const preview = page.getByRole("region", { name: "What's in the report" });
      await expect(preview).toBeVisible();
      await expectUsable(preview.getByRole("button", { name: "Copy" }));
      await expect(preview.locator('[data-crash-field="errorType"]')).toHaveText("TypeError");
      await expect(preview.locator('[data-crash-field="where"]')).toContainText("app:///renderer/");
      await expect(preview.locator('[data-crash-field="time"]')).not.toBeEmpty();
      await expect(page.locator("body")).not.toContainText(ATHLETE_WORDS);
      await testInfo.attach("board-3-before-send.png", {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await settleNetwork();
      expect(sentry.requests, "the crash itself sent something").toEqual([]);
      const shown = await shownPreview(preview);

      await send.click();
      await expect(page.getByRole("button", { name: "Report sent" })).toBeVisible();
      await expect(page.getByRole("status")).toHaveText("Thank you. It helps us fix this.");
      expect(sentry.requests).toHaveLength(1);
      const request = sentry.requests[0]!;
      const event = sentryFixtureEvent(request);
      expect(withoutKindAndTime(previewFromSentryEvent(event))).toEqual(shown);
      expect(event.timestamp! % 60).toBe(0);
      expect(request.body).not.toContain(ATHLETE_WORDS);
      expect(request.body).not.toMatch(/\/Users\/|\\\\Users\\\\|enduragent:\/\//u);
      expect(request.headers["user-agent"]).toMatch(/^sentry\.javascript\.core\/\d+\.\d+\.\d+$/u);
      expect(Object.keys(request.headers).sort()).toEqual([
        "accept-encoding",
        "accept-language",
        "connection",
        "content-length",
        "content-type",
        "host",
        "sec-fetch-dest",
        "sec-fetch-mode",
        "sec-fetch-site",
        "user-agent",
      ]);
      expect(request.headers["accept-language"]).toBe("*");
      expect(Object.keys(event).sort()).toEqual([
        "contexts",
        "event_id",
        "exception",
        "level",
        "platform",
        "release",
        "sdk",
        "timestamp",
      ]);
      await testInfo.attach("board-3-sent.png", {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await stopRecording(testInfo.outputPath("board-3.webm")).catch(() => undefined);
    } finally {
      await close(scenario);
    }
  });

  test("board 4: crashes that closed the app wait for the next launch and its Send", async ({
    playwright,
  }, testInfo) => {
    let scenario: Scenario | undefined;
    try {
      scenario = await open(playwright);
      await scenario.fixture.evaluateMain(`
        const error = new RangeError(${JSON.stringify(ATHLETE_WORDS)});
        process.emit("uncaughtExceptionMonitor", error, "uncaughtException");
        return true;
      `);
      const cdp = await scenario.page.context().newCDPSession(scenario.page);
      const crashed = scenario.page.waitForEvent("crash");
      void cdp.send("Page.crash").catch(() => undefined);
      await crashed;
      await settleNetwork();
      expect(scenario.sentry.requests, "a crash sent something").toEqual([]);

      await relaunch(playwright, scenario);
      const { page, sentry } = scenario;
      const stopRecording = await recordScreencast(page.context(), page, {
        testInfo: { retry: testInfo.retry },
      });
      const card = page.locator("[data-crash-card]");
      await expect(card).toHaveAttribute("data-crash-card", "asking");
      await expect(
        page.getByRole("heading", { name: "Enduragent closed unexpectedly 2 times" }),
      ).toBeVisible();
      await expect(
        page.getByText("Send the crash reports to help us fix it? They have no chat text."),
      ).toBeVisible();
      await expect(page.getByRole("combobox", { name: "Message your coach" })).toBeEnabled();
      const toggle = page.getByRole("button", { name: "What's in it" });
      await expectUsable(toggle);
      await expectUsable(page.getByRole("button", { name: "Don't send" }));
      const send = page.getByRole("button", { name: "Send 2 reports" });
      await expectUsable(send);
      await settleNetwork();
      expect(sentry.requests, "the next launch sent something before the click").toEqual([]);

      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      const preview = page.locator("[data-crash-preview]");
      await expect(preview.locator('[data-crash-field="errorType"]')).toHaveText([
        "RangeError",
        "Native crash",
      ]);
      await expect(page.getByText(/The app itself stopped/u)).toBeVisible();
      await expect(page.locator("body")).not.toContainText(ATHLETE_WORDS);
      const shown = await Promise.all(
        (await preview.locator("[data-crash-report-fields]").all()).map((fields) =>
          shownPreview(fields),
        ),
      );
      await testInfo.attach("board-4-asking.png", {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await send.click();
      await expect(page.getByText("2 reports sent. Thank you.")).toBeVisible();
      expect(sentry.requests).toHaveLength(2);
      const sent = sentry.requests.map((request) =>
        withoutKindAndTime(previewFromSentryEvent(sentryFixtureEvent(request))),
      );
      expect(sent).toEqual(shown);
      for (const request of sentry.requests) {
        expect(request.body).not.toContain(ATHLETE_WORDS);
      }
      await testInfo.attach("board-4-sent.png", {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await expect(card).toHaveCount(0, { timeout: 10_000 });
      await stopRecording(testInfo.outputPath("board-4.webm")).catch(() => undefined);

      await relaunch(playwright, scenario);
      await expect(
        scenario.page.getByRole("combobox", { name: "Message your coach" }),
      ).toBeVisible();
      await settleNetwork();
      await expect(scenario.page.locator("[data-crash-card]")).toHaveCount(0);
    } finally {
      await close(scenario);
    }
  });

  test("board 4: Don't send deletes the saved report without sending it", async ({
    playwright,
  }) => {
    let scenario: Scenario | undefined;
    try {
      scenario = await open(playwright);
      await scenario.fixture.evaluateMain(`
        process.emit("uncaughtExceptionMonitor", new TypeError("x"), "uncaughtException");
        return true;
      `);
      await relaunch(playwright, scenario);
      await expect(
        scenario.page.getByRole("heading", { name: "Enduragent closed unexpectedly last time" }),
      ).toBeVisible();
      await scenario.page.getByRole("button", { name: "Don't send" }).click();
      await expect(scenario.page.locator("[data-crash-card]")).toHaveCount(0);

      await relaunch(playwright, scenario);
      await expect(
        scenario.page.getByRole("combobox", { name: "Message your coach" }),
      ).toBeVisible();
      await settleNetwork();
      await expect(scenario.page.locator("[data-crash-card]")).toHaveCount(0);
      expect(scenario.sentry.requests).toEqual([]);
    } finally {
      await close(scenario);
    }
  });
  test("a build without a Sentry address saves nothing and offers no Send", async ({
    playwright,
  }) => {
    test.skip(
      (process.env.ENDURAGENT_SENTRY_DSN ?? "") !== "",
      "this app build has a Sentry address, so it would offer Send",
    );
    let scenario: Scenario | undefined;
    try {
      scenario = await open(playwright, { sentryAddress: false });
      await scenario.fixture.evaluateMain(`
        process.emit("uncaughtExceptionMonitor", new TypeError("x"), "uncaughtException");
        return true;
      `);
      const reports = join(scenario.fixture.paths.userData, "crash-reports");
      const files = (): string[] => {
        try {
          return readdirSync(reports).sort();
        } catch {
          return [];
        }
      };
      expect(files()).toEqual([]);
      await relaunch(playwright, scenario, () => {
        mkdirSync(reports, { recursive: true, mode: 0o700 });
        const report = {
          kind: "native",
          errorType: "Native crash",
          frames: [],
          appVersion: "0.9.0",
          os: { name: "macOS", version: "15" },
          time: null,
        };
        const expired = Date.now() - 31 * 24 * 60 * 60 * 1_000;
        writeFileSync(
          join(reports, "00000000-0000-4000-8000-000000000001.json"),
          `${JSON.stringify({ schemaVersion: 1, savedAt: expired, report })}\n`,
          { mode: 0o600 },
        );
        writeFileSync(
          join(reports, "session.json"),
          `${JSON.stringify({ startedAt: expired, appVersion: "0.9.0" })}\n`,
          { mode: 0o600 },
        );
      });
      const { page } = scenario;
      await expect(page.getByRole("combobox", { name: "Message your coach" })).toBeVisible();
      await settleNetwork();
      await expect(page.locator("[data-crash-card]")).toHaveCount(0);
      expect(files()).toEqual([]);

      expect(await poisonChatState(page)).toBeGreaterThan(0);
      await expect(page.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
      await expect(page.getByRole("region", { name: "What's in the report" })).toBeVisible();
      await expectUsable(page.getByRole("button", { name: "Restart Enduragent" }));
      await expect(page.getByRole("button", { name: "Send crash report" })).toHaveCount(0);
      await settleNetwork();
      expect(scenario.sentry.requests).toEqual([]);
    } finally {
      await close(scenario);
    }
  });
});
