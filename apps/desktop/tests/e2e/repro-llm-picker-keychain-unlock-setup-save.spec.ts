import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test as base, type Browser, type Page } from "@playwright/test";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "../helpers/desktop-fixture.js";
import {
  coachSetupCard,
  expectOpenOnCoach,
  openCoachApiKeyPanel,
  openView,
} from "../helpers/coach-setup.js";
import { recordScreencast } from "../helpers/screencast.js";

const TOKEN = "q".repeat(43);
const ANTHROPIC_KEY = `sk-ant-api03-${"0".repeat(80)}`;
const ENCRYPTION_UNAVAILABLE =
  "macOS encryption is unavailable. Make sure Keychain is available, then try again.";
const STEP_HOLD_MS = 1_200;
const LOCKED_AT_START = "desktop-credential-backend refused encryption-unavailable keychain-locked";

interface ScriptRequest {
  readonly method: string;
  readonly params: unknown;
}

interface LlmRuntimeRequest {
  readonly provider?: string;
  readonly model?: string;
  readonly api_key?: string;
  readonly clear_credential?: boolean;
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

const athleteState = {
  schemaVersion: "1",
  lastUpdated: "1998-08-26T08:00:00.000Z",
  freshness: "fresh",
  degraded: false,
  lastSynced: null,
  athleteProfile: {},
  currentStatus: {},
  derivedMetrics: {},
  recentActivities: [],
  plannedWorkouts: [],
  wellness: {},
} as const;

class ScriptedCoach {
  readonly llmRequests: LlmRuntimeRequest[] = [];
  readonly unexpected: string[] = [];
  private llm = { provider: "anthropic", model: "claude-sonnet-5-6", configured: false };

  readonly script: DesktopFixtureScript = {
    onRequest: (value) => {
      const request = value as ScriptRequest;
      switch (request.method) {
        case "getSetupStatus":
          return response({ schemaVersion: 1, durableTrainingData: true });
        case "getLanguagePreference":
          return response({ value: null });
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
          return response(athleteState);
        case "configureRuntime":
          return response(this.configure(request.params));
        case "getRuntimeConfig":
          return response(this.runtimeConfig());
        default:
          this.unexpected.push(request.method);
          throw new Error(`Unexpected Coach request: ${request.method}`);
      }
    },
  };

  private configure(params: unknown) {
    const request = params as {
      readonly llm?: LlmRuntimeRequest;
      readonly intervals?: unknown;
      readonly session?: unknown;
    };
    const llm = request.llm;
    if (llm !== undefined) {
      this.llmRequests.push(llm);
      this.llm = {
        provider: llm.provider ?? this.llm.provider,
        model: llm.model ?? this.llm.model,
        configured:
          llm.clear_credential !== true && (this.llm.configured || llm.api_key !== undefined),
      };
    }
    return {
      schemaVersion: 3,
      status: "applied",
      applied: {
        llm: llm !== undefined,
        intervals: request.intervals !== undefined,
        session: request.session !== undefined,
      },
    };
  }

  private runtimeConfig() {
    return {
      schemaVersion: 3,
      llm: {
        provider: this.llm.provider,
        model: this.llm.model,
        credential_configured: this.llm.configured,
      },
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
    };
  }
}

interface Desktop {
  readonly page: Page;
  readonly fixture: RunningDesktopFixture;
  readonly coach: ScriptedCoach;
  unlockKeychain(): Promise<void>;
}

const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ playwright }, use, testInfo) => {
    const coach = new ScriptedCoach();
    const lockDirectory = await mkdtemp(join(tmpdir(), "enduragent-e2e-keychain-"));
    const lockMarker = join(lockDirectory, "keychain-locked");
    await writeFile(lockMarker, "locked\n");
    let fixture: RunningDesktopFixture | undefined;
    let browser: Browser | undefined;
    let page: Page | undefined;
    let stopScreencast: ((path: string) => Promise<void>) | undefined;
    try {
      fixture = await launchDesktopFixture({
        script: coach.script,
        token: TOKEN,
        width: 1180,
        height: 820,
        colorScheme: "light",
        reducedMotion: true,
        routeChatAttachmentComposer: true,
        extraEnv: {
          LANG: "en_US.UTF-8",
          TZ: "UTC",
          ENDURAGENT_ACCEPTANCE_KEYCHAIN_LOCK_FILE: lockMarker,
        },
      });
      browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
      const context = browser.contexts()[0];
      page = context?.pages().find((entry) => entry.url().startsWith("enduragent://app/"));
      if (context === undefined || page === undefined) {
        throw new Error("Playwright did not find the Electron renderer");
      }
      await context.route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
      await context.tracing.start({ screenshots: true, snapshots: true });
      stopScreencast = await recordScreencast(context, page, { testInfo });
      await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
        timeout: 30_000,
      });
      await use({
        page,
        fixture,
        coach,
        unlockKeychain: () => rm(lockMarker, { force: true }),
      });
    } finally {
      const failed = testInfo.status !== testInfo.expectedStatus;
      await stopScreencast?.(testInfo.outputPath("video.webm")).catch(() => undefined);
      if (page !== undefined) {
        await page
          .context()
          .tracing.stop(failed ? { path: testInfo.outputPath("trace.zip") } : undefined)
          .catch(() => undefined);
      }
      if (failed && fixture !== undefined) {
        const surfaces = (["console", "stdout", "stderr"] as const).map(
          (surface) => `${surface}\n${fixture?.readCapturedSurface(surface) ?? ""}`,
        );
        await writeFile(
          testInfo.outputPath("desktop.log"),
          [`unexpected coach requests: ${coach.unexpected.join(", ")}`, ...surfaces].join("\n\n"),
        ).catch(() => undefined);
      }
      await browser?.close().catch(() => undefined);
      await fixture?.close().catch(() => undefined);
      await rm(lockDirectory, { recursive: true, force: true });
    }
  },
});

test("Setup saves an API key once the athlete unlocks the Keychain the app started with locked @macos-only", async ({
  desktop,
}, testInfo) => {
  const { page, fixture } = desktop;
  const shell = page.locator("[data-shell]");
  const card = coachSetupCard(page);
  const coachAiRow = card.locator('[data-setup-row="ai"]');

  await expectOpenOnCoach(page);
  await expect(coachAiRow).toHaveAttribute("data-state", "pending");
  await expect(card.locator('[data-setup-row="training"]')).toHaveCount(0);
  await expect
    .poll(() => fixture.readCapturedSurface("stderr"), {
      message: "precondition: the app should have started with the Keychain locked",
    })
    .toContain(LOCKED_AT_START);
  await page.screenshot({ path: testInfo.outputPath("setup-keychain-locked-at-start.png") });
  await page.waitForTimeout(STEP_HOLD_MS);

  await desktop.unlockKeychain();
  const panel = await openCoachApiKeyPanel(page);
  await panel.locator('input[data-slot="anthropic"]').fill(ANTHROPIC_KEY);
  await page.screenshot({ path: testInfo.outputPath("setup-key-pasted.png") });
  await page.waitForTimeout(STEP_HOLD_MS);
  await panel.getByRole("button", { name: "Save API key", exact: true }).click();

  const outcome = async (): Promise<string> => {
    const refusal = page.getByText(ENCRYPTION_UNAVAILABLE);
    if ((await refusal.count()) > 0) return `refused: ${ENCRYPTION_UNAVAILABLE}`;
    return (await card.count()) === 0 ? "saved" : "pending";
  };
  await expect
    .poll(outcome, {
      message:
        "After unlocking the Keychain, Setup should save the Anthropic key and show it connected, " +
        `not "${ENCRYPTION_UNAVAILABLE}"`,
    })
    .toBe("saved");
  await page.screenshot({ path: testInfo.outputPath("setup-key-saved.png") });
  await expect(shell).toHaveAttribute("data-shell", "app");
  await expect(page.getByRole("textbox", { name: "Message your coach" })).toBeEnabled();

  await openView(page, "Settings");
  const aiRow = page.locator('[data-setup-host="settings"] [data-setup-row="ai"]');
  await expect(aiRow).toHaveAttribute("data-state", "ready");
  await expect(aiRow.locator("[data-setup-row-title]")).toHaveText("API key");
  await expect(aiRow.locator("[data-setup-row-subtitle]")).toHaveText(
    "Connected · powers your coach",
  );
  expect(desktop.coach.llmRequests).toContainEqual(
    expect.objectContaining({ provider: "anthropic", api_key: ANTHROPIC_KEY }),
  );
  await page.waitForTimeout(STEP_HOLD_MS);
});
