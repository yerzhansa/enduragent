import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Browser, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "../helpers/desktop-fixture.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { recordScreencast } from "../helpers/screencast.js";

const TOKEN = "r".repeat(43);
const CHAT_ID = "desktop";
const TURN_ID = "turn-retry-during-plan";
const MESSAGE = "Move my long ride to Sunday";
const PROVIDER_DOWN = "The model provider is having trouble — try again in a few minutes.";
const PARTIAL = "Moving the long ride";
const REPLY = "Sunday works. Your long ride is now on Sunday.";
const WAIT_REASON = "To retry, finish the Plan questions or choose Later.";
const CHECK_REASON = "To retry, finish checking your Plan answer.";
const UNCLEAR_COMMITMENT = "Keep my evenings free";

interface ScriptRequest {
  readonly method: string;
  readonly params: unknown;
}

interface QueuedMessage {
  readonly queuedMessageId: string;
  readonly messageId: string;
  readonly submissionId: string;
  readonly attachmentIds: readonly string[];
  readonly text: string;
  readonly kind: "ordinary";
  readonly position: number;
  readonly restored: false;
}

const reply = (value: unknown): readonly string[] => [JSON.stringify(value)];

class FirstTurnFailsRetrySucceeds {
  readonly retries: string[] = [];
  private revision = 0;
  private items: QueuedMessage[] = [];
  private claim: { readonly claimId: string; readonly queuedMessageIds: string[] } | null = null;

  constructor(
    private readonly partial: boolean,
    failedBeforeLaunch: boolean,
  ) {
    if (!failedBeforeLaunch) return;
    this.queue("submission-before-launch", MESSAGE);
    this.claim = { claimId: "claim-1", queuedMessageIds: ["queued-1"] };
    this.revision += 1;
  }

  private queue(submissionId: string, text: string): void {
    this.revision += 1;
    this.items.push({
      queuedMessageId: `queued-${this.revision}`,
      messageId: `message-${this.revision}`,
      submissionId,
      attachmentIds: [],
      text,
      kind: "ordinary",
      position: this.items.length,
      restored: false,
    });
  }

  private snapshot() {
    return {
      schemaVersion: 1 as const,
      revision: this.revision,
      items: this.items,
      ...(this.claim === null
        ? {}
        : { retryRequired: { ...this.claim, turnId: TURN_ID, status: "retry-required" } }),
    };
  }

  wrap(plan: DesktopFixtureScript): DesktopFixtureScript {
    return {
      onRequest: (value) => {
        const request = value as ScriptRequest;
        if (request.method === "getChatQueue") return reply(this.snapshot());
        if (request.method === "enqueueChatMessage") {
          const params = request.params as { submissionId: string; text: string };
          if (!this.items.some((item) => item.submissionId === params.submissionId)) {
            this.queue(params.submissionId, params.text);
          }
          return reply(this.snapshot());
        }
        return plan.onRequest(value);
      },
      onStreamRequest: async (value, emitFrame) => {
        const request = value as ScriptRequest;
        const emit = (event: Record<string, unknown>) =>
          emitFrame(JSON.stringify({ ...event, turnId: TURN_ID }));
        if (request.method === "resumeChatQueue") {
          const queued = this.items[0];
          if (queued === undefined || this.claim !== null) {
            return JSON.stringify({ snapshot: this.snapshot() });
          }
          emit({ type: "turn-start", chatId: CHAT_ID });
          if (this.partial) emit({ type: "text_delta", delta: PARTIAL });
          emit({
            type: "error",
            chatId: CHAT_ID,
            error_class: "unknown",
            kind: "provider-down",
            athleteMessage: PROVIDER_DOWN,
            message: { key: "coach.error.providerDown" },
            overflowAttempts: 0,
            timeoutAttempts: 0,
            rateLimitAttempts: 0,
            duration_ms: 1,
            compactions: 0,
          });
          this.claim = { claimId: "claim-1", queuedMessageIds: [queued.queuedMessageId] };
          this.revision += 1;
          throw new Error("Scripted Coach turn failed");
        }
        if (request.method === "retryQueuedTurn") {
          this.retries.push((request.params as { claimId: string }).claimId);
          emit({ type: "turn-start", chatId: CHAT_ID });
          emit({ type: "text_delta", delta: REPLY });
          emit({ type: "final-text", text: REPLY });
          this.items = [];
          this.claim = null;
          this.revision += 1;
          return JSON.stringify({ snapshot: this.snapshot(), response: { text: REPLY } });
        }
        if (plan.onStreamRequest === undefined) throw new Error(`Unexpected ${request.method}`);
        return plan.onStreamRequest(value, emitFrame);
      },
    };
  }
}

interface Scenario {
  readonly page: Page;
  readonly chat: FirstTurnFailsRetrySucceeds;
  close(): Promise<void>;
}

async function launch(
  playwright: PlaywrightWorkerArgs["playwright"],
  shape: { readonly partial: boolean; readonly answerCheckOpen: boolean },
): Promise<Scenario> {
  const scratch = await mkdtemp(join(tmpdir(), "chat-retry-during-plan-"));
  const backend = new PlanCreationBackend(join(scratch, "store.db"));
  const chat = new FirstTurnFailsRetrySucceeds(shape.partial, shape.answerCheckOpen);
  let fixture: RunningDesktopFixture | undefined;
  let browser: Browser | undefined;
  try {
    await backend.open();
    if (shape.answerCheckOpen) {
      await backend.seedTrainingCreation();
      await backend.seedLegacyCommitments(UNCLEAR_COMMITMENT);
    } else {
      await backend.seedLibrary({ creation: false, active: false, closed: false });
    }
    fixture = await launchDesktopFixture({
      script: chat.wrap(backend.script),
      token: TOKEN,
      width: 1180,
      height: 820,
      colorScheme: "light",
      reducedMotion: true,
      hidden: true,
      routeChatAttachmentComposer: true,
      extraEnv: { LANG: "en_US.UTF-8", TZ: "UTC" },
    });
    browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
    const context = browser.contexts()[0];
    const page = context?.pages().find((entry) => entry.url().startsWith("enduragent://app/"));
    if (context === undefined || page === undefined) {
      throw new Error("Playwright did not find the Electron renderer");
    }
    await context.route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
    const stopRecording = await recordScreencast(context, page, {
      testInfo: { retry: test.info().retry },
    });
    await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
      timeout: 30_000,
    });
    const opened = { browser, fixture };
    return {
      page,
      chat,
      async close() {
        await stopRecording(test.info().outputPath("video.webm")).catch(() => undefined);
        await opened.browser.close().catch(() => undefined);
        await opened.fixture.close().catch(() => undefined);
        await backend.close().catch(() => undefined);
        await rm(scratch, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await browser?.close().catch(() => undefined);
    await fixture?.close().catch(() => undefined);
    await backend.close().catch(() => undefined);
    await rm(scratch, { recursive: true, force: true });
    throw error;
  }
}

async function expectRetryWaits(page: Page, chat: FirstTurnFailsRetrySucceeds, reason: string) {
  const retries = page.getByRole("button", { name: "Retry message" });
  let enabledRetries = 0;
  for (const retry of await retries.all()) {
    if (!(await retry.isVisible()) || !(await retry.isEnabled())) continue;
    enabledRetries += 1;
    await retry.click();
    await page.waitForTimeout(500);
  }
  expect(
    { enabledRetries, retriesSent: chat.retries.length },
    "While Plan creation holds Chat, Chat offers an enabled Retry that sends nothing",
  ).toEqual({ enabledRetries: 0, retriesSent: 0 });
  await expect(retries).toHaveCount(1);
  await expect(retries).toBeDisabled();
  await expect(page.getByText(reason, { exact: true })).toBeVisible();
  await expect(
    page.locator("button.chat-discard:visible, button.chat-message-discard:visible"),
  ).toBeEnabled();
}

async function expectRetrySends(page: Page, chat: FirstTurnFailsRetrySucceeds) {
  const retries = page.getByRole("button", { name: "Retry message" });
  await expect(retries).toBeEnabled();
  await expect(page.getByText(WAIT_REASON)).toHaveCount(0);
  await expect(page.getByText(CHECK_REASON)).toHaveCount(0);
  await page.waitForTimeout(600);
  await page.screenshot({ path: test.info().outputPath("plan-released.png") });
  await retries.click();
  await expect(
    page.getByRole("log", { name: "Coach conversation" }).getByText(REPLY, { exact: true }),
  ).toBeVisible();
  expect(chat.retries).toEqual(["claim-1"]);
  await page.waitForTimeout(600);
  await page.screenshot({ path: test.info().outputPath("retried.png") });
}

for (const partial of [false, true]) {
  const failure = partial ? "a reply that stopped partway" : "a message the coach never answered";
  test(`Retry for ${failure} waits while a Plan question is open and works after Later`, async ({
    playwright,
  }) => {
    test.setTimeout(120_000);
    const { page, chat, close } = await launch(playwright, { partial, answerCheckOpen: false });
    try {
      const navigation = page.getByRole("navigation", { name: "Main navigation" });
      const retries = page.getByRole("button", { name: "Retry message" });
      await page.locator("#message").fill(MESSAGE);
      await page.getByRole("button", { name: "Send message" }).click();
      await expect(page.getByRole("alert")).toContainText(PROVIDER_DOWN);
      await expect(retries).toHaveCount(1);
      await expect(retries).toBeEnabled();
      await expect(page.getByText(WAIT_REASON)).toHaveCount(0);
      await page.waitForTimeout(600);
      await page.screenshot({ path: test.info().outputPath("failed.png") });

      await navigation.getByRole("button", { name: "Calendar", exact: true }).click();
      await page.getByRole("button", { name: "Start a Plan in Chat", exact: true }).click();
      await expect(
        page.locator('[data-parity="question.card"][data-question="goal"]').getByRole("heading"),
      ).toBeVisible();
      await expect(
        page.getByRole("log", { name: "Coach conversation" }).getByText(MESSAGE, { exact: true }),
      ).toBeVisible();
      await page.waitForTimeout(600);
      await page.screenshot({ path: test.info().outputPath("plan-holds-chat.png") });
      await expectRetryWaits(page, chat, WAIT_REASON);

      await page.getByRole("button", { name: "Later", exact: true }).click();
      await expectRetrySends(page, chat);
    } finally {
      await close();
    }
  });
}

test("Retry for a failed message waits while a Plan answer check is open and works after Skip for now", async ({
  playwright,
}) => {
  test.setTimeout(120_000);
  const { page, chat, close } = await launch(playwright, { partial: false, answerCheckOpen: true });
  try {
    await expect(
      page.getByRole("region", { name: "I could not use that answer", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Later", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Retry message" }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    await page.screenshot({ path: test.info().outputPath("plan-holds-chat.png") });
    await expectRetryWaits(page, chat, CHECK_REASON);
    await expect(page.getByText(WAIT_REASON)).toHaveCount(0);

    await page.getByRole("button", { name: "Skip for now", exact: true }).click();
    await expectRetrySends(page, chat);
  } finally {
    await close();
  }
});
