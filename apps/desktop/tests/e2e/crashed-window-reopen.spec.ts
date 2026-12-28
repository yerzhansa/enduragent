import { writeFile } from "node:fs/promises";
import { expect, test as base } from "@playwright/test";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "../helpers/desktop-fixture.js";
import { createNewChatFeed } from "../helpers/new-chat-feed.js";

const TOKEN = "w".repeat(43);
const FORCED_CRASH_REASON = process.platform === "linux" ? "crashed" : "killed";
const ELECTRON = `const { createRequire } = process.getBuiltinModule("module");
  const { app, BrowserWindow } = createRequire(process.cwd() + "/package.json")("electron");`;

function response(value: unknown): readonly string[] {
  return [JSON.stringify(value)];
}

const script: DesktopFixtureScript = {
  onRequest(value) {
    const request = value as { readonly method: string };
    switch (request.method) {
      case "getRuntimeConfig":
        return response({
          schemaVersion: 3,
          llm: { provider: "anthropic", model: "fixture", credential_configured: false },
          intervals: {
            athlete_id: "0",
            credential_configured: false,
            managedByEnvironment: { athleteId: false },
          },
          session: {
            historyTokenBudgetRatio: 0.3,
            idleMinutes: 0,
            dailyResetHour: 4,
            resetArchiveRetentionDays: 0,
            timezone: "UTC",
            managedByEnvironment: {
              historyTokenBudgetRatio: false,
              idleMinutes: false,
              dailyResetHour: false,
              resetArchiveRetentionDays: false,
              timezone: false,
            },
          },
        });
      case "getSetupStatus":
        return response({ schemaVersion: 1, durableTrainingData: false });
      case "getLanguagePreference":
        return response({ value: null });
      case "getUnitsPreference":
        return response({ value: "metric", source: "default" });
      case "getChatQueue":
        return response({ schemaVersion: 1, revision: 0, items: [] });
      case "hasSession":
        return response({ hasSession: false });
      case "getCoachDecision":
        return response({ decision: null });
      case "getTimelinePage":
        return response({
          schemaVersion: 1,
          status: "page",
          items: [],
          reachedStart: true,
          reachedEnd: true,
        });
      case "getConversationMigration":
        return response({ schemaVersion: 1, status: "empty" });
      case "getConversationHistory":
        return response({ schemaVersion: 1, messages: 0, firstLocalDay: null });
      case "listPlanningRequests":
        return response({ deliveries: [], planCreation: null });
      case "resumePlanningRequests":
        return response({ deliveries: [] });
      default:
        throw new Error(`Unexpected Coach request: ${request.method}`);
    }
  },
};

const WINDOW_LOADING = `${ELECTRON}
  return BrowserWindow.getAllWindows().map((window) => window.webContents.isLoading());`;

const WINDOW_PAGES = `${ELECTRON}
  return await Promise.all(
    BrowserWindow.getAllWindows().map(async (window) => {
      if (window.webContents.isCrashed()) return "crashed page";
      return await Promise.race([
        window.webContents.executeJavaScript(
          'document.querySelector("[data-shell]")?.getAttribute("data-onboarding") ?? "no app page"',
        ),
        new Promise((resolve) => setTimeout(() => resolve("no answer"), 1_000)),
      ]);
    }),
  );`;

const test = base.extend<{ crashApp: RunningDesktopFixture }>({
  crashApp: async ({ playwright }, use, testInfo) => {
    let fixture: RunningDesktopFixture | undefined;
    try {
      fixture = await launchDesktopFixture({
        script,
        chatFeed: createNewChatFeed(),
        token: TOKEN,
        width: 1180,
        height: 820,
        colorScheme: "light",
        reducedMotion: true,
        inspectMain: true,
        extraEnv: { LANG: "en_US.UTF-8", TZ: "UTC" },
      });
      const browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
      try {
        const context = browser.contexts()[0];
        const page = context?.pages().find((entry) => entry.url().startsWith("enduragent://app/"));
        if (context === undefined || page === undefined) {
          throw new Error("Playwright did not find the Electron renderer");
        }
        await context.route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
        await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
          timeout: 30_000,
        });
        await page.screenshot({ path: testInfo.outputPath("before-crash.png") });
      } finally {
        await browser.close();
      }
      await use(fixture);
    } finally {
      await fixture
        ?.evaluateMain<void>(
          `${ELECTRON}
          for (const window of BrowserWindow.getAllWindows()) {
            if (window.webContents.isCrashed()) window.webContents.reload();
          }`,
        )
        .catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      await fixture?.close().catch(() => undefined);
    }
  },
});

test("reopening the window after its page crashed shows the app again", async ({
  crashApp: fixture,
}, testInfo) => {
  await expect.poll(() => fixture.evaluateMain<boolean[]>(WINDOW_LOADING)).toEqual([false]);

  const reason = await fixture.evaluateMain<string>(`${ELECTRON}
    const window = BrowserWindow.getAllWindows()[0];
    const gone = new Promise((resolve) =>
      window.webContents.once("render-process-gone", (_event, details) => resolve(details.reason)),
    );
    window.webContents.forcefullyCrashRenderer();
    return await gone;`);
  expect(reason).toBe(FORCED_CRASH_REASON);
  await expect.poll(() => fixture.evaluateMain<string[]>(WINDOW_PAGES)).toEqual(["crashed page"]);
  await new Promise((resolve) => setTimeout(resolve, 2_000));

  await fixture.evaluateMain<void>(`${ELECTRON}
    app.emit("activate");`);

  let seen: readonly string[] = [];
  try {
    await expect
      .poll(
        async () => {
          seen = await fixture.evaluateMain<string[]>(WINDOW_PAGES);
          return seen;
        },
        {
          message: "The athlete reopens the window and still sees the blank, crashed page",
          timeout: 20_000,
        },
      )
      .toEqual(["settled"]);
  } finally {
    await writeFile(testInfo.outputPath("windows.json"), JSON.stringify(seen, null, 2));
  }
});
