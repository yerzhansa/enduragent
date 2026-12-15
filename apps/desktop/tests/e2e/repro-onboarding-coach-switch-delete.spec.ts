import { writeFile } from "node:fs/promises";
import { expect, test as base, type Browser, type Page } from "@playwright/test";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "../helpers/desktop-fixture.js";
import {
  coachSetupCard,
  connectApiKeyInCoach,
  connectApiKeyInSettings,
  expectOpenOnCoach,
} from "../helpers/coach-setup.js";
import { recordScreencast } from "../helpers/screencast.js";

const TOKEN = "a".repeat(43);
const ANTHROPIC_KEY = `sk-ant-api03-${"0".repeat(80)}`;
const OPENROUTER_KEY = `sk-or-v1-${"0".repeat(64)}`;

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
  private llm = { provider: "anthropic", model: "synthetic-model", configured: false };

  readonly script: DesktopFixtureScript = {
    onRequest: (value) => {
      const request = value as ScriptRequest;
      switch (request.method) {
        case "getSetupStatus":
          return response({ schemaVersion: 1, durableTrainingData: true });
        case "getUnitsPreference":
          return response({ value: "metric", source: "default" });
        case "setUnitsPreference":
          return response({ value: "metric", source: "cycling" });
        case "getChatQueue":
          return response({ schemaVersion: 1, revision: 0, items: [] });
        case "resumeChatQueue":
          return response({ snapshot: { schemaVersion: 1, revision: 0, items: [] } });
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
      if (llm.clear_credential === true) {
        if (llm.provider === this.llm.provider) this.llm = { ...this.llm, configured: false };
      } else {
        this.llm = {
          provider: llm.provider ?? this.llm.provider,
          model: llm.model ?? this.llm.model,
          configured: this.llm.configured || llm.api_key !== undefined,
        };
      }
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
  readonly coach: ScriptedCoach;
}

const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ playwright }, use, testInfo) => {
    const coach = new ScriptedCoach();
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
        extraEnv: {
          LANG: "en_US.UTF-8",
          TZ: "UTC",
          // The key check after saving an OpenRouter key answers locally, as openrouter.ai does for a fake key.
          ENDURAGENT_ACCEPTANCE_OPENROUTER_AUTHORIZE_LOG: testInfo.outputPath(
            "openrouter-authorize.log",
          ),
          ENDURAGENT_ACCEPTANCE_OPENROUTER_CREDIT: "unknown",
        },
      });
      browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
      const context = browser.contexts()[0];
      const page = context?.pages().find((entry) => entry.url().startsWith("enduragent://app/"));
      if (context === undefined || page === undefined) {
        throw new Error("Playwright did not find the Electron renderer");
      }
      await context.route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
      await context.tracing.start({ screenshots: true, snapshots: true });
      const stopScreencast = await recordScreencast(context, page, { testInfo });
      await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
        timeout: 30_000,
      });
      try {
        await use({ page, coach });
      } finally {
        const failed = testInfo.status !== testInfo.expectedStatus;
        await stopScreencast(testInfo.outputPath("video.webm")).catch(() => undefined);
        await context.tracing
          .stop(failed ? { path: testInfo.outputPath("trace.zip") } : undefined)
          .catch(() => undefined);
      }
    } finally {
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

async function saveApiKey(page: Page, provider: "Anthropic" | "OpenRouter", key: string) {
  await connectApiKeyInSettings(
    page,
    provider === "OpenRouter"
      ? { provider: "OpenRouter", slot: "openrouter", key }
      : { slot: "anthropic", key },
  );
}

async function navigate(page: Page, name: "Coach" | "Settings") {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name, exact: true })
    .click();
}

test("keeps a working coach out of the Setup gate after a Coach switch and a key delete", async ({
  desktop,
}, testInfo) => {
  const { page, coach } = desktop;
  const shell = page.locator("[data-shell]");

  await expectOpenOnCoach(page);
  await connectApiKeyInCoach(page, { slot: "anthropic", key: ANTHROPIC_KEY });
  await expect(coachSetupCard(page)).toHaveCount(0);
  await expect(shell).toHaveAttribute("data-shell", "app");

  await navigate(page, "Settings");
  await expect(page.getByRole("heading", { name: "Setup", exact: true })).toBeVisible();
  await saveApiKey(page, "OpenRouter", OPENROUTER_KEY);

  await navigate(page, "Coach");
  await navigate(page, "Settings");
  await expect(page.locator("#coach-provider-label")).toContainText("OpenRouter");

  await page.locator("#coach-provider").click();
  await page.getByRole("option", { name: "Anthropic", exact: true }).click();
  await expect(page.locator("#coach-provider-label")).toContainText("Anthropic");
  await expect
    .poll(() => coach.llmRequests.map((request) => request.provider))
    .toEqual(["anthropic", "openrouter", "anthropic"]);
  await expect(shell).toHaveAttribute("data-shell", "app");

  await navigate(page, "Coach");
  await navigate(page, "Settings");
  await page.getByRole("button", { name: "Delete the OpenRouter credential" }).click();
  await page.getByRole("button", { name: "Confirm deletion of the OpenRouter credential" }).click();
  const deleted = page.getByText("Credential deleted locally.");
  await expect(deleted).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath("after-delete.png") });

  const mainView = await page.evaluate(async () => {
    const auth = (
      window as unknown as {
        enduragentAuth: {
          llmConfiguration(): Promise<{ active: unknown }>;
          credentialStatuses(): Promise<readonly { slot: string }[]>;
        };
      }
    ).enduragentAuth;
    const configuration = await auth.llmConfiguration();
    const statuses = await auth.credentialStatuses();
    return {
      active: configuration.active,
      anthropic: statuses.find((entry) => entry.slot === "anthropic") ?? null,
      openrouter: statuses.find((entry) => entry.slot === "openrouter") ?? null,
    };
  });
  expect(mainView, "main no longer reports a working Anthropic coach").toMatchObject({
    active: { provider: "anthropic" },
    anthropic: { state: "configured", runtimeState: "active" },
  });

  await expect(
    shell,
    "Chat and the rest of the app disappear after deleting an unused key",
  ).toHaveAttribute("data-shell", "app", { timeout: 1_000 });
  await navigate(page, "Coach");
  await expect(shell).toHaveAttribute("data-view", "chat");
  await expect(
    coachSetupCard(page),
    `Coach asks the athlete to choose an AI again although main reports the coach running on Anthropic (${JSON.stringify(mainView)})`,
  ).toHaveCount(0, { timeout: 1_000 });
});
