import { writeFile } from "node:fs/promises";
import { expect, test as base, type Browser, type Page } from "@playwright/test";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "../helpers/desktop-fixture.js";
import { recordScreencast } from "../helpers/screencast.js";
import { TRAINING_CURRENT_ATHLETE_STATE } from "../helpers/training-current-athlete-state.js";

const TOKEN = "k".repeat(43);

interface ScriptRequest {
  readonly method: string;
  readonly params: unknown;
}

interface LangObserverWindow {
  __observedLangs?: string[];
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function response(value: unknown): readonly string[] {
  return [JSON.stringify(value)];
}

const emptyAttachmentComposer = {
  schemaVersion: 1,
  capabilities: {
    schemaVersion: 1,
    active: { provider: "test", model: "text-only", transport: "test" },
    documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
    completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
    plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
    images: {
      enabled: false,
      mediaTypes: [],
      reason: "model_incompatible",
      source: "maintained_catalogue",
      checkedAt: "1998-08-26T00:00:00.000Z",
    },
  },
  draft: null,
} as const;

const runtimeConfig = {
  schemaVersion: 3,
  llm: { provider: "codex-agent", model: "synthetic-codex", credential_configured: true },
  intervals: {
    athlete_id: "0",
    credential_configured: true,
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
} as const;

class DelayedLanguageCoach {
  readonly unexpected: string[] = [];
  languageReads = 0;
  private holdNextRead = false;
  private holdStarted = deferred<void>();
  private holdRelease = deferred<void>();

  armHoldOnNextLanguageRead(): void {
    this.holdNextRead = true;
    this.holdStarted = deferred<void>();
    this.holdRelease = deferred<void>();
  }

  waitForHeldLanguageRead(): Promise<void> {
    return this.holdStarted.promise;
  }

  releaseHeldLanguageRead(): void {
    this.holdNextRead = false;
    this.holdRelease.resolve();
  }

  readonly script: DesktopFixtureScript = {
    onRequest: async (value) => {
      const request = value as ScriptRequest;
      switch (request.method) {
        case "getSetupStatus":
          return response({ schemaVersion: 1, durableTrainingData: true });
        case "getLanguagePreference":
          this.languageReads += 1;
          if (this.holdNextRead) {
            this.holdNextRead = false;
            this.holdStarted.resolve();
            await this.holdRelease.promise;
          }
          return response({ value: "de" });
        case "setLanguagePreference":
          return response(request.params);
        case "getUnitsPreference":
          return response({ value: "metric", source: "default" });
        case "setUnitsPreference":
          return response({ value: "metric", source: "cycling" });
        case "getChatQueue":
          return response({ schemaVersion: 1, revision: 0, items: [] });
        case "getChatAttachmentComposer":
        case "saveChatAttachmentDraftText":
        case "removeChatAttachment":
        case "retryChatAttachment":
        case "selectChatAttachmentWorkout":
        case "clearChatAttachmentDraft":
          return response(emptyAttachmentComposer);
        case "hasSession":
          return response({ hasSession: false });
        case "getCoachDecision":
          return response({ decision: null });
        case "getTranscriptPage":
        case "getArchivedTranscriptPage":
          return response({ schemaVersion: 1, status: "page", turns: [], nextCursor: null });
        case "listArchivedConversations":
          return response({ schemaVersion: 1, conversations: [], truncated: false });
        case "resumePlanningRequests":
          return response({ deliveries: [] });
        case "listPlanningRequests":
          return response({ deliveries: [], planCreation: null });
        case "getSpendSummary":
          return response({
            schemaVersion: 1,
            currency: "USD",
            today: { spend: 0, cap: null },
            routes: [],
          });
        case "getAthleteState":
          return response(TRAINING_CURRENT_ATHLETE_STATE);
        case "getRuntimeConfig":
          return response(runtimeConfig);
        case "configureRuntime":
          return response({
            schemaVersion: 3,
            status: "applied",
            applied: { llm: true, intervals: true, session: true },
          });
        case "getPlanState":
        case "getPlanningReadModel":
        case "plan.list":
          throw new Error("Plan unavailable in this fixture");
        default:
          this.unexpected.push(request.method);
          throw new Error(`Unexpected Coach request: ${request.method}`);
      }
    },
  };
}

interface Desktop {
  readonly page: Page;
  readonly coach: DelayedLanguageCoach;
}

function installLangObserver(): void {
  const host = window as unknown as LangObserverWindow;
  const recorded = [document.documentElement.lang];
  host.__observedLangs = recorded;
  new MutationObserver(() => {
    const next = document.documentElement.lang;
    if (recorded.at(-1) !== next) recorded.push(next);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
}

function readObservedLangs(): readonly string[] {
  return (window as unknown as LangObserverWindow).__observedLangs ?? [];
}

const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ playwright }, use, testInfo) => {
    const coach = new DelayedLanguageCoach();
    let fixture: RunningDesktopFixture | undefined;
    let browser: Browser | undefined;
    try {
      fixture = await launchDesktopFixture({
        script: coach.script,
        token: TOKEN,
        width: 1180,
        height: 820,
        colorScheme: "light",
        reducedMotion: true,
        routeLanguagePreference: true,
        extraEnv: { LANG: "en_US.UTF-8", TZ: "UTC" },
      });
      browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
      const context = browser.contexts()[0];
      const page = context?.pages().find((entry) => entry.url().startsWith("enduragent://app/"));
      if (context === undefined || page === undefined) {
        throw new Error("Playwright did not find the Electron renderer");
      }
      await context.route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
      await context.tracing.start({ screenshots: true, snapshots: true }).catch(() => undefined);
      const stopScreencast = await recordScreencast(context, page, { testInfo });
      await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
        timeout: 30_000,
      });
      try {
        await use({ page, coach });
      } finally {
        coach.releaseHeldLanguageRead();
        const failed = testInfo.status !== testInfo.expectedStatus;
        await stopScreencast(testInfo.outputPath("video.webm")).catch(() => undefined);
        await context.tracing
          .stop(failed ? { path: testInfo.outputPath("trace.zip") } : undefined)
          .catch(() => undefined);
      }
    } finally {
      coach.releaseHeldLanguageRead();
      if (testInfo.status !== testInfo.expectedStatus && fixture !== undefined) {
        const surfaces = (["console", "stdout", "stderr"] as const).map(
          (surface) => `${surface}\n${fixture?.readCapturedSurface(surface) ?? ""}`,
        );
        await writeFile(
          testInfo.outputPath("desktop.log"),
          [`unexpected coach requests: ${coach.unexpected.join(", ")}`, ...surfaces].join("\n\n"),
        ).catch(() => undefined);
      }
      await browser?.close().catch(() => undefined);
      const outcome = await fixture?.close();
      if (outcome !== undefined) expect(outcome.livePids).toEqual([]);
    }
  },
});

test("opening Settings keeps the saved non-OS language on screen while refreshing", async ({
  desktop,
}, testInfo) => {
  const { page, coach } = desktop;
  await expect(page.locator("html")).toHaveAttribute("lang", "de", { timeout: 15_000 });
  const navigation = page.locator("nav");
  await expect(
    navigation.getByRole("button", { name: "Einstellungen", exact: true }),
  ).toBeVisible();
  await page.evaluate(installLangObserver);
  await page.waitForTimeout(400);

  coach.armHoldOnNextLanguageRead();
  await navigation.getByRole("button", { name: "Einstellungen", exact: true }).click();
  await coach.waitForHeldLanguageRead();
  await page.waitForTimeout(1_000);

  const inFlightLang = await page.locator("html").getAttribute("lang");
  const inFlightNavText = (await navigation.innerText()).trim();
  const inFlightHeading = (await page.locator("h1:visible").first().innerText()).trim();
  await page.screenshot({ path: testInfo.outputPath("while-refreshing.png") });

  coach.releaseHeldLanguageRead();
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath("after-refresh.png") });

  const observedLangs = await page.evaluate(readObservedLangs);

  expect
    .soft(
      inFlightLang,
      "Document language switched away from German while Settings re-read the saved language",
    )
    .toBe("de");
  expect
    .soft(
      inFlightHeading,
      "Settings page heading switched to English while Settings re-read the saved language",
    )
    .toBe("Einstellungen");
  expect
    .soft(
      inFlightNavText,
      "Sidebar navigation flashed English labels while Settings re-read the saved language",
    )
    .toContain("Einstellungen");
  expect(
    observedLangs,
    "The app briefly flashed to another language while opening Settings",
  ).toEqual(["de"]);
  await expect(
    page.getByText("Die App und der Coach verwenden diese Sprache.", { exact: true }),
  ).toBeVisible();
});
