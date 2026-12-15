import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test as base, type Browser, type Locator, type Page } from "@playwright/test";
import { createNewChatFeed } from "../helpers/new-chat-feed.js";
import {
  coachSetupCard,
  expectOpenOnCoach,
  openCoachApiKeyPanel,
  openView,
  ridesChip,
  settingsSetup,
} from "../helpers/coach-setup.js";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "../helpers/desktop-fixture.js";

const TOKEN = "o".repeat(43);
const SYNTHETIC_KEY = `sk-or-v1-${"0".repeat(64)}`;
const ANTHROPIC_KEY = `sk-ant-api03-${"0".repeat(80)}`;
const INTERVALS_APPROVAL = "a".repeat(64);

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

interface RuntimeRequest {
  readonly llm?: LlmRuntimeRequest;
  readonly intervals?: unknown;
  readonly session?: unknown;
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

class OpenRouterCoach {
  readonly llmRequests: LlmRuntimeRequest[] = [];
  readonly unexpected: string[] = [];
  private llm: { readonly provider: string; readonly model: string; readonly configured: boolean } =
    { provider: "anthropic", model: "synthetic-model", configured: false };
  private intervalsConfigured = false;

  readonly script: DesktopFixtureScript = {
    onRequest: (value) => {
      const request = value as ScriptRequest;
      switch (request.method) {
        case "getSetupStatus":
          return response({ schemaVersion: 1, durableTrainingData: false });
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
        case "sync":
          return response({
            schemaVersion: 1,
            published: false,
            referenceSucceeded: true,
            requests: { store: 0, reference: 0, total: 0 },
            droppedActivities: {
              overall: { total: 0, visible: 0, restrictions: [], other: 0 },
              recent7Days: { total: 0, visible: 0, restrictions: [], other: 0 },
            },
          });
        case "verify_intervals_credential":
          return response({ approval: INTERVALS_APPROVAL });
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
    const request = params as RuntimeRequest;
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
    if (request.intervals !== undefined) this.intervalsConfigured = true;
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
        credential_configured: this.intervalsConfigured,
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

interface OpenRouterDesktop {
  readonly page: Page;
  readonly fixture: RunningDesktopFixture;
  readonly coach: OpenRouterCoach;
  approveSignIn(): Promise<void>;
  connectIntervals(): Promise<void>;
}

async function authorizeLines(log: string): Promise<readonly string[]> {
  const text = await readFile(log, "utf8").catch(() => "");
  return text.split("\n").filter((line) => line.length > 0);
}

const test = base.extend<{ openRouterDesktop: OpenRouterDesktop }>({
  openRouterDesktop: async ({ playwright }, use, testInfo) => {
    const coach = new OpenRouterCoach();
    const directory = await mkdtemp(join(tmpdir(), "openrouter-e2e-"));
    const log = join(directory, "authorize.log");
    const intervalsLog = join(directory, "intervals-authorize.log");
    let approved = 0;
    let fixture: RunningDesktopFixture | undefined;
    let browser: Browser | undefined;
    try {
      fixture = await launchDesktopFixture({
        script: coach.script,
        chatFeed: createNewChatFeed(),
        token: TOKEN,
        width: 1180,
        height: 820,
        colorScheme: "light",
        reducedMotion: true,
        hidden: true,
        extraEnv: {
          LANG: "en_US.UTF-8",
          TZ: "UTC",
          ENDURAGENT_ACCEPTANCE_OPENROUTER_AUTHORIZE_LOG: log,
          ENDURAGENT_ACCEPTANCE_INTERVALS_AUTHORIZE_LOG: intervalsLog,
        },
      });
      browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
      const context = browser.contexts()[0];
      const page = context?.pages().find((entry) => entry.url().startsWith("enduragent://app/"));
      if (context === undefined || page === undefined) {
        throw new Error("Playwright did not find the Electron renderer");
      }
      await context.route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
      await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
        timeout: 30_000,
      });
      await use({
        page,
        fixture,
        coach,
        async approveSignIn() {
          await expect.poll(async () => (await authorizeLines(log)).length).toBe(approved + 1);
          const lines = await authorizeLines(log);
          approved = lines.length;
          const authorize = new URL(lines.at(-1) ?? "");
          expect(authorize.origin + authorize.pathname).toBe("https://openrouter.ai/auth");
          expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
          const callback = new URL(authorize.searchParams.get("callback_url") ?? "");
          expect(callback.hostname).toBe("localhost");
          callback.hostname = "127.0.0.1";
          callback.searchParams.set("code", "acceptance-code");
          callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");
          const reply = await fetch(callback);
          expect(reply.status).toBe(200);
        },
        async connectIntervals() {
          const signInPanel = page.locator('[data-setup-panel="training"]');
          if (!(await signInPanel.isVisible())) {
            await page.locator('[data-setup-trigger="training"]').click();
          }
          await signInPanel
            .getByRole("button", { name: "Sign in with Intervals.icu", exact: true })
            .click();
          await expect.poll(async () => (await authorizeLines(intervalsLog)).length).toBe(1);
          const [line] = await authorizeLines(intervalsLog);
          const authorize = new URL(line ?? "");
          const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
          callback.searchParams.set("code", "acceptance-code");
          callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");
          const reply = await fetch(callback);
          expect(reply.ok).toBe(true);
          await expect(
            page.locator('[data-setup-row="training"] [data-setup-disc="ready"]'),
          ).toBeVisible();
        },
      });
    } finally {
      if (testInfo.status !== testInfo.expectedStatus && fixture !== undefined) {
        const surfaces = (["console", "stdout", "stderr", "dom"] as const).map(
          (surface) => `${surface}\n${fixture?.readCapturedSurface(surface) ?? ""}`,
        );
        await writeFile(
          testInfo.outputPath("desktop.log"),
          [`unexpected coach requests: ${coach.unexpected.join(", ")}`, ...surfaces].join("\n\n"),
        ).catch(() => undefined);
      }
      await browser?.close().catch(() => undefined);
      const outcome = await fixture?.close();
      await rm(directory, { recursive: true, force: true });
      if (outcome !== undefined) {
        expect(outcome.livePids).toEqual([]);
        expect(outcome.listenerCount).toBe(0);
      }
    }
  },
});

async function chooseOpenRouter(page: Page): Promise<void> {
  const setup = settingsSetup(page);
  await setup.locator('[data-setup-trigger="ai"]').click();
  await page.locator('[data-setup-menu="ai"] [data-lane="openrouter"]').click();
  await expect(setup.locator('[data-setup-panel="openrouter"]')).toBeVisible();
}

async function signInWithOpenRouterFromCoach(page: Page): Promise<Locator> {
  const card = coachSetupCard(page);
  await card.getByRole("button", { name: "Choose AI", exact: true }).click();
  const picker = card.locator('[data-setup-panel="ai-picker"]');
  await expect(picker).toBeVisible();
  await picker.locator('[data-coach-ai-option="openrouter"] input[type="radio"]').check();
  await picker.getByRole("button", { name: "Sign in free with OpenRouter", exact: true }).click();
  const panel = card.locator('[data-setup-panel="openrouter"]');
  await expect(panel).toBeVisible();
  return panel;
}

async function expectConnected(page: Page): Promise<void> {
  const row = settingsSetup(page).locator('[data-setup-row="ai"]');
  await expect(row.locator("[data-setup-row-title]")).toHaveText("OpenRouter");
  await expect(row.locator("[data-setup-row-subtitle]")).toHaveText(
    "Connected · powers your coach",
  );
  await expect(row).toHaveAttribute("data-state", "ready");
}

async function openSettings(page: Page): Promise<void> {
  await openView(page, "Settings");
  await expect(page.getByRole("heading", { name: "Setup", exact: true })).toBeVisible();
}

async function connectTrainingData(desktop: OpenRouterDesktop): Promise<void> {
  const { page } = desktop;
  const shell = page.locator("[data-shell]");
  await expect(shell).toHaveAttribute("data-view", "chat");
  const chip = ridesChip(page);
  await expect(chip, "Coach asks for rides while no training data is connected").toBeVisible();
  await chip.getByRole("button", { name: "Connect intervals.icu", exact: true }).click();
  await expect(shell).toHaveAttribute("data-view", "settings");
  await expect(settingsSetup(page).locator('[data-setup-panel="training"]')).toBeVisible();
  await desktop.connectIntervals();
  await openView(page, "Coach");
  await expect(chip, "connecting intervals.icu gives Coach its training data").toHaveCount(0);
  await expect(shell).toHaveAttribute("data-shell", "app");
}

async function expectNoSecretInRenderer(desktop: OpenRouterDesktop): Promise<void> {
  await expect(desktop.page.locator('input[data-slot="openrouter"]')).toHaveCount(0);
  const html = await desktop.page.content();
  expect(html).not.toContain(SYNTHETIC_KEY);
  expect(html).not.toContain("acceptance-code");
  for (const surface of ["console", "stdout", "stderr", "dom"] as const) {
    expect(desktop.fixture.readCapturedSurface(surface)).not.toContain(SYNTHETIC_KEY);
    expect(desktop.fixture.readCapturedSurface(surface)).not.toContain("acceptance-code");
  }
}

test("connects OpenRouter by signing in through the browser, with no key pasted", async ({
  openRouterDesktop: desktop,
}, testInfo) => {
  const { page } = desktop;
  await expectOpenOnCoach(page);
  const card = coachSetupCard(page);
  await expect(card.locator('[data-setup-row="ai"]')).toHaveAttribute("data-state", "pending");
  await expect(card.locator('[data-setup-row="training"]')).toHaveAttribute(
    "data-state",
    "pending",
  );
  const panel = await signInWithOpenRouterFromCoach(page);
  await expect(panel.getByRole("button", { name: "Waiting for browser…" })).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("waiting-for-browser.png") });

  await desktop.approveSignIn();

  await expect(card, "Coach drops the Setup card once OpenRouter is connected").toHaveCount(0);
  await expect(page.locator('[data-coach-card-receipt="setup-ai"]')).toContainText(
    "Coach AI connected: OpenRouter",
  );
  await expect(
    ridesChip(page),
    "Coach still asks for rides while no training data is connected",
  ).toBeVisible();
  expect(desktop.coach.llmRequests).toContainEqual(
    expect.objectContaining({ provider: "openrouter", api_key: SYNTHETIC_KEY }),
  );
  await expectNoSecretInRenderer(desktop);
  await page.screenshot({ path: testInfo.outputPath("connected.png") });

  await openSettings(page);
  await expectConnected(page);
  await expect(settingsSetup(page).locator('[data-setup-row="training"]')).toHaveAttribute(
    "data-state",
    "pending",
  );
});

test("signs in to OpenRouter again from Settings after setup", async ({
  openRouterDesktop: desktop,
}, testInfo) => {
  const { page } = desktop;
  await expectOpenOnCoach(page);
  await signInWithOpenRouterFromCoach(page);
  await desktop.approveSignIn();
  await expect(coachSetupCard(page)).toHaveCount(0);
  await connectTrainingData(desktop);

  await openSettings(page);
  await expectConnected(page);
  await expect(
    page.getByRole("button", { name: "Delete the OpenRouter credential" }),
  ).toBeVisible();

  await chooseOpenRouter(page);
  const panel = settingsSetup(page).locator('[data-setup-panel="openrouter"]');
  await expect(panel).toContainText(
    "Signing in again replaces the key on this Mac. The old key keeps working on OpenRouter until you delete it there.",
  );
  await panel.getByRole("button", { name: "Sign in again", exact: true }).click();
  await desktop.approveSignIn();

  await expectConnected(page);
  await expect(panel).toHaveCount(0);
  expect(
    desktop.coach.llmRequests.filter((request) => request.api_key === SYNTHETIC_KEY),
  ).toHaveLength(2);
  await expectNoSecretInRenderer(desktop);
  await page.screenshot({ path: testInfo.outputPath("settings-signed-in-again.png") });
});

async function setUpWithAnthropicKey(desktop: OpenRouterDesktop): Promise<void> {
  const { page } = desktop;
  await expectOpenOnCoach(page);
  const panel = await openCoachApiKeyPanel(page);
  await panel.locator("#credential-anthropic-coach").fill(ANTHROPIC_KEY);
  await panel.getByRole("button", { name: "Save API key", exact: true }).click();
  await expect(coachSetupCard(page)).toHaveCount(0);
  await connectTrainingData(desktop);
}

function coachRoute(page: Page) {
  return page
    .getByRole("region", { name: "Coach", exact: true })
    .locator("div", { hasText: /^Coach route$/u })
    .locator("xpath=following-sibling::*[1]");
}

test("refreshes Settings after an OpenRouter sign-in replaces a pasted Anthropic key", async ({
  openRouterDesktop: desktop,
}, testInfo) => {
  const { page } = desktop;
  await setUpWithAnthropicKey(desktop);
  await openSettings(page);
  await expect(coachRoute(page)).toContainText("Anthropic");

  await chooseOpenRouter(page);
  const panel = settingsSetup(page).locator('[data-setup-panel="openrouter"]');
  await expect(panel).toContainText(
    "Opens OpenRouter in your browser; the key you approve stays on this Mac. The approval page calls this app localhost.",
  );
  await panel.getByRole("button", { name: "Sign in with OpenRouter", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Waiting for browser…" })).toBeDisabled();
  await desktop.approveSignIn();

  await expectConnected(page);
  await expect(
    page.getByRole("button", { name: "Delete the OpenRouter credential" }),
  ).toBeVisible();
  await expect(coachRoute(page)).toContainText("OpenRouter");
  await expectNoSecretInRenderer(desktop);
  await page.screenshot({ path: testInfo.outputPath("settings-after-sign-in.png") });
});
