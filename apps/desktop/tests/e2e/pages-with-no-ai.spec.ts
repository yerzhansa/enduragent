import type { Locator, Page } from "@playwright/test";
import {
  expect,
  STUB_KEY,
  STUB_REPLY,
  test,
  type ModelRequest,
} from "./fixtures/open-on-coach-desktop.js";
import { newChatPage } from "../helpers/new-chat-page.js";

const VERDICT_CTA = "Choose an AI to get the coach’s verdict on this ride.";
const LIMITS_NEED_AI = "Choose an AI below to turn typed limits into chips, or skip this step.";
const WAITING_TEXT = "How should I train this week?";
const WAITING_CAPTION = "Not sent yet · sends when you connect an AI";
const SIGN_IN_OPENROUTER = "Sign in free with OpenRouter";
const STARTERS_WITHOUT_RIDES = [
  "Build a training plan",
  "What should I ride today?",
  "How do I find my FTP?",
];
const STARTERS_WITH_RIDES = [
  "Review my latest ride",
  "Build a training plan",
  "How’s my form this week?",
];

function setupCard(page: Page): Locator {
  return page.locator('[data-coach-card="setup"]');
}

function nav(page: Page, name: string): Locator {
  return page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name, exact: true });
}

function aiNeededCard(page: Page): Locator {
  return page.locator('[data-coach-card="ai-needed"]');
}

function step(page: Page, name: "goal" | "week" | "limits"): Locator {
  return page.locator(`[data-parity="step.${name}"]`);
}

async function top(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("element has no box");
  return box.y;
}

async function sendWaiting(page: Page): Promise<void> {
  const composer = page.locator("#message");
  await composer.fill(WAITING_TEXT);
  await composer.press("Enter");
  await expect(page.locator("[data-waiting-message]"), "the message waits").toContainText(
    WAITING_TEXT,
  );
  await expect(aiNeededCard(page)).toBeVisible();
}

async function sendWaitingInNewChat(page: Page): Promise<void> {
  const chat = newChatPage(page);
  await chat.say(WAITING_TEXT);
  await expect(chat.athleteMessages).toContainText([WAITING_TEXT]);
  await expect(chat.log.getByText(WAITING_CAPTION), "the message waits").toBeVisible();
  await expect(aiNeededCard(page)).toBeVisible();
}

async function startPlanToLimits(page: Page): Promise<Locator> {
  const shell = page.locator("[data-shell]");
  await nav(page, "Calendar").click();
  await expect(shell).toHaveAttribute("data-view", "calendar");
  await page.getByRole("button", { name: "Start a Plan in Chat", exact: true }).click();
  await expect(shell, "Start a Plan in Chat lands in Coach").toHaveAttribute("data-view", "chat");
  await step(page, "goal")
    .locator('[data-parity="goal.focus-tile"]', { hasText: "Raise FTP" })
    .click();
  const week = step(page, "week");
  await week.locator('[data-parity="week.preset"]').nth(1).click();
  await week.getByText("Most weeks", { exact: true }).click();
  await week.getByRole("button", { name: "Continue", exact: true }).click();
  return step(page, "limits");
}

async function expectLimitsPointBelow(limits: Locator, chooser: Locator): Promise<void> {
  await limits.locator('[data-parity="limits.field"]').fill("No rides on Friday");
  const line = limits.getByText(LIMITS_NEED_AI, { exact: true });
  await expect(line, "a typed limit that needs an AI says so").toBeVisible();
  await expect(
    limits.getByRole("button", { name: "Choose AI" }),
    "one place to choose",
  ).toHaveCount(0);
  await expect(chooser).toBeVisible();
  expect(await top(chooser), "the AI chooser sits below the line").toBeGreaterThan(await top(line));
}

function starters(page: Page): Locator {
  return page.locator("[data-starter-prompts]");
}

function repliesTo(requests: readonly ModelRequest[], text: string): number {
  return requests.filter((request) => request.stream && request.body.includes(text)).length;
}

async function connectStubKey(page: Page): Promise<void> {
  const card = setupCard(page);
  await card.getByRole("button", { name: "Choose AI", exact: true }).click();
  await expect(card.locator('[data-setup-panel="ai-picker"]')).toBeVisible();
  await card.getByRole("button", { name: "Use an API key instead", exact: true }).click();
  const panel = card.locator('[data-setup-panel="api-key"]');
  await expect(panel).toBeVisible();
  await panel.locator("#onboarding-llm-provider-coach").click();
  await page.getByRole("option", { name: "DeepSeek", exact: true }).click();
  await panel.locator("#credential-deepseek-coach").fill(STUB_KEY);
  await panel.locator("button", { hasText: /^Save$/u }).click();
  await expect(card.locator('[data-setup-row="ai"]')).toHaveCount(0, { timeout: 30_000 });
}

async function addRecentRide(
  page: Page,
  openOnCoach: { dropRecentRide(): Promise<void> },
): Promise<void> {
  await expect(page.locator("[data-shell]")).toHaveAttribute("data-shell", "app");
  await expect(setupCard(page).locator('[data-setup-row="ai"]')).toBeVisible();
  await openOnCoach.dropRecentRide();
  await expect(setupCard(page).locator('[data-setup-row="training"]')).toHaveCount(0, {
    timeout: 30_000,
  });
}

test.describe("Pages with no AI (ADR-0095 Slice 6)", () => {
  test.use({ newChat: true });

  test("Activity review asks for an AI only in the verdict, and Choose AI opens the Coach picker", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests } = openOnCoach;
    const shell = page.locator("[data-shell]");
    await addRecentRide(page, openOnCoach);

    await nav(page, "Activity review").click();
    await expect(shell).toHaveAttribute("data-view", "activity-review");
    const verdict = page.locator("[data-coach-verdict]");
    await expect(verdict).toContainText(VERDICT_CTA, { timeout: 30_000 });
    await expect(verdict).not.toContainText("Choose one in Settings");
    await openOnCoach.shot("b7b-activity-no-ai");

    await verdict.getByRole("button", { name: "Choose AI", exact: true }).click();
    await expect(shell, "Choose AI lands in Coach").toHaveAttribute("data-view", "chat");
    await expect(
      setupCard(page).locator('[data-setup-panel="ai-picker"]'),
      "the Board 2 picker is open",
    ).toBeVisible();
    await openOnCoach.shot("verdict-choose-ai-picker");
    expect(modelRequests, "no model call without an AI").toHaveLength(0);
  });

  test("with a message waiting, Choose AI in the verdict focuses the sign-in in the reply", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests } = openOnCoach;
    const shell = page.locator("[data-shell]");
    await addRecentRide(page, openOnCoach);
    await sendWaitingInNewChat(page);

    await nav(page, "Activity review").click();
    await expect(shell).toHaveAttribute("data-view", "activity-review");
    const verdict = page.locator("[data-coach-verdict]");
    await expect(verdict).toContainText(VERDICT_CTA, { timeout: 30_000 });
    await verdict.getByRole("button", { name: "Choose AI", exact: true }).click();
    await expect(shell, "Choose AI lands in Coach").toHaveAttribute("data-view", "chat");
    const signIn = aiNeededCard(page).getByRole("button", {
      name: SIGN_IN_OPENROUTER,
      exact: true,
    });
    await expect(signIn, "the reply's first choice takes focus").toBeFocused();
    await expect(signIn, "the reply is on screen").toBeInViewport();
    await expect(setupCard(page).locator('[data-setup-panel="ai-picker"]')).toHaveCount(0);
    await openOnCoach.shot("verdict-choose-ai-waiting");
    expect(modelRequests, "no model call without an AI").toHaveLength(0);
  });

  test("Ask the coach about this ride with no AI lands in Coach and the message waits", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests } = openOnCoach;
    const shell = page.locator("[data-shell]");
    await addRecentRide(page, openOnCoach);

    await nav(page, "Activity review").click();
    await expect(page.locator("[data-coach-verdict]")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Ask the coach about this ride", exact: true }).click();
    await expect(shell).toHaveAttribute("data-view", "chat");
    const composer = page.locator("#message");
    await expect(composer, "the draft is in the message box").toHaveValue(
      /^What do you make of my ride/u,
    );
    const draft = await composer.inputValue();
    await composer.press("Enter");
    const chat = newChatPage(page);
    await expect(chat.athleteMessages).toContainText([draft]);
    await expect(chat.log.getByText(WAITING_CAPTION), "the message waits").toBeVisible();
    await expect(page.locator('[data-coach-card="ai-needed"]')).toBeVisible();
    await openOnCoach.shot("ask-coach-waiting");
    expect(modelRequests, "no model call without an AI").toHaveLength(0);
  });
});

test.describe("Pages with no AI: Plan creation (ADR-0095 Slice 6)", () => {
  test("Calendar works with no AI, and Start a Plan in Chat reaches an active Plan", async ({
    openOnCoach,
  }) => {
    test.setTimeout(150_000);
    const { page, modelRequests } = openOnCoach;
    const shell = page.locator("[data-shell]");
    await addRecentRide(page, openOnCoach);

    await nav(page, "Calendar").click();
    await expect(shell).toHaveAttribute("data-view", "calendar");
    await expect(page.locator("[data-calendar-grid] [data-activity-id]").first()).toBeVisible({
      timeout: 30_000,
    });
    await openOnCoach.shot("b7a-calendar-no-ai");

    const limits = await startPlanToLimits(page);
    await expectLimitsPointBelow(limits, setupCard(page).locator('[data-setup-trigger="ai"]'));
    await openOnCoach.shot("plan-limits-no-ai");

    await limits.getByRole("button", { name: "Skip", exact: true }).click();
    const draft = page.locator('[data-parity="draft.card"]');
    await draft.getByRole("button", { name: "Activate Plan", exact: true }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Activate Plan", exact: true })
      .click();
    await nav(page, "Calendar").click();
    await expect(shell).toHaveAttribute("data-view", "calendar");
    await expect(
      page.getByText(/^Raise FTP · (?:starts |Training Week 1 of )/u),
      "the Plan is active, whether it starts today or later",
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-calendar-state="ready"]')).toContainText("Week 1");
    await openOnCoach.shot("calendar-plan-without-ai");
    expect(modelRequests, "no model call without an AI").toHaveLength(0);
  });

  test("with a message waiting, the Plan limits line points to the reply below", async ({
    openOnCoach,
  }) => {
    test.setTimeout(150_000);
    const { page, modelRequests } = openOnCoach;
    await addRecentRide(page, openOnCoach);
    await sendWaiting(page);

    const limits = await startPlanToLimits(page);
    await expectLimitsPointBelow(limits, aiNeededCard(page));
    await openOnCoach.shot("plan-limits-waiting");
    expect(modelRequests, "no model call without an AI").toHaveLength(0);
  });
});

test.describe("Pages with no AI: starters (ADR-0095 Slice 6)", () => {
  test.use({ newChat: true });

  test("starter prompts follow training data and send once through the chat queue", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests } = openOnCoach;
    await expect(page.locator("[data-shell]")).toHaveAttribute("data-shell", "app");
    await expect(starters(page), "no starters before an AI is chosen").toHaveCount(0);

    await connectStubKey(page);
    await expect(page.locator('[data-coach-card="rides-chip"]')).toBeVisible();
    await expect(starters(page)).toContainText("Try asking");
    await expect(starters(page).getByRole("button")).toHaveText(STARTERS_WITHOUT_RIDES);
    await openOnCoach.shot("b6b-ai-no-rides");

    await openOnCoach.dropRide();
    await expect(page.locator('[data-coach-card="rides-chip"]')).toHaveCount(0, {
      timeout: 30_000,
    });
    await expect(starters(page).getByRole("button")).toHaveText(STARTERS_WITH_RIDES);
    await openOnCoach.shot("b6a-ready");

    const release = openOnCoach.holdReplies();
    await starters(page).getByRole("button", { name: STARTERS_WITH_RIDES[0], exact: true }).click();
    await expect(starters(page), "starters leave once a message is sent").toHaveCount(0);
    await expect
      .poll(() => repliesTo(modelRequests, STARTERS_WITH_RIDES[0]!), { timeout: 30_000 })
      .toBe(1);
    await expect(starters(page), "starters stay gone while the reply runs").toHaveCount(0);
    release();
    const conversation = page.getByRole("log", { name: "Coach conversation" });
    await expect(conversation.getByText(STUB_REPLY, { exact: true })).toHaveCount(1, {
      timeout: 30_000,
    });
    await expect(conversation.getByText(STARTERS_WITH_RIDES[0]!, { exact: true })).toHaveCount(1);
    expect(repliesTo(modelRequests, STARTERS_WITH_RIDES[0]!), "the starter sends once").toBe(1);
    await expect(starters(page)).toHaveCount(0);
    await openOnCoach.shot("starter-sent");
  });
});
