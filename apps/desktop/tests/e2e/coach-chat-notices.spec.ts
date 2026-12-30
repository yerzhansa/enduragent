import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChatState, StoppedReply } from "@enduragent/coach-contract";
import { expect, test as base, type Page } from "@playwright/test";
import { openView } from "../helpers/coach-setup.js";
import { chatRpcDefault, openFakeCoachChat } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest, type StubReply } from "../helpers/real-coach-app.js";

const ASKED = "How was my ride yesterday";
const LATER = "And what should I do tomorrow";
const WRITTEN = "Yesterday you rode easy";
const MILLION = 1_000_000;

let answer: (body: string) => StubReply;

const test = realCoachAppTest({
  timezone: "UTC",
  reply: (body) => answer(body),
  prepareHome: (home) =>
    writeFile(
      join(home, "config", "daily-spend-cap.json"),
      JSON.stringify({ version: 2, dailyCapUsd: 0.05, mode: "enforce" }),
      { mode: 0o600 },
    ),
});

const message = { messageId: "m1", text: ASKED, attachments: [] };
const stopped = (reason: StoppedReply["reason"]): StoppedReply => ({
  turnId: "t1",
  messages: [message],
  text: "",
  reason,
});

async function nothingShowsTwice(page: Page, text: string): Promise<void> {
  await expect(page.getByText(text)).toHaveCount(1);
}

test("the reply that reaches the daily limit ends, and the next message waits with the notice", async ({
  app,
}, testInfo) => {
  let finish: () => void = () => undefined;
  const rest = new Promise<string>((resolve) => {
    finish = () => resolve(" for two hours.");
  });
  answer = () => ({ stallAfter: WRITTEN, rest, inputTokens: MILLION });
  await app.onboard();
  const chat = newChatPage(app.page);
  await chat.say(ASKED);
  await expect(chat.coachMessages).toContainText(WRITTEN);
  await chat.say(LATER);
  await expect(chat.waitingItems).toContainText([LATER]);
  finish();

  await expect(chat.coachMessages).toContainText([`${WRITTEN} for two hours.`]);
  await expect(chat.notice).toContainText(
    "You’ve reached today’s $0.05 spend cap, so new messages wait until tomorrow.",
  );
  await expect(chat.waiting).toContainText("Sends tomorrow, or when you raise the spend cap.");
  await expect(chat.waitingItems).toContainText([LATER]);
  await expect(chat.athleteMessages).toHaveCount(1);
  await app.page.screenshot({ path: testInfo.outputPath("daily-limit.png") });
  expect(app.provider.requests.filter(({ body }) => body.includes(LATER))).toEqual([]);

  answer = () => "Rest tomorrow.";
  await chat.notice.getByRole("button", { name: "Open Settings" }).click();
  const cap = app.page.getByRole("spinbutton", { name: "Daily cap (USD)" });
  await cap.fill("50");
  await cap.press("Enter");
  await openView(app.page, "Coach");
  await expect(chat.coachMessages.last()).toContainText("Rest tomorrow.", { timeout: 30_000 });
  await expect(chat.athleteMessages.last()).toContainText(LATER);
  await expect(chat.waiting).toHaveCount(0);
  await expect(chat.notice).toHaveCount(0);
});

base("the next notice shows when the first is solved", async ({ playwright }, testInfo) => {
  const feed = createNewChatFeed({
    stopped: stopped("stopped"),
    sending: { kind: "ai-refused", failure: "auth", provider: "deepseek" },
  });
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const { notice } = newChatPage(app.page);
    await expect(notice).toHaveCount(1);
    await expect(notice).toContainText("DeepSeek didn’t accept this key.");
    const opensAt = "1998-08-27T00:00:00.000Z";
    feed.show({ sending: { kind: "spend-cap", capUsd: 2, opensAt } });
    await expect(notice).toHaveCount(1);
    await expect(notice).toContainText("You’ve reached today’s $2.00 spend cap");
    feed.show({ sending: { kind: "ready", capReachedUsd: null } });
    await expect(notice).toHaveCount(1);
    await expect(notice).toContainText("Response stopped");
    feed.show({ stopped: null });
    await expect(notice).toHaveCount(0);
  } finally {
    await app.close();
  }
});

base("the stopped notice is above the text box", async ({ playwright }, testInfo) => {
  const feed = createNewChatFeed({ stopped: stopped("stopped") });
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const { notice } = newChatPage(app.page);
    for (const width of [1180, 760]) {
      await app.fixture.setViewport(width, 820);
      await expect.poll(() => app.page.evaluate(() => innerWidth)).toBe(width);
      const above = await notice.boundingBox();
      const frame = await app.page.locator(".composer-shell").boundingBox();
      if (above === null || frame === null) throw new Error("the notice or the text box is hidden");
      const gap = frame.y - (above.y + above.height);
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(16);
      expect([above.x, above.width]).toEqual([frame.x, frame.width]);
    }
  } finally {
    await app.close();
  }
});

base("an error goes away when the reply arrives", async ({ playwright }, testInfo) => {
  const feed = createNewChatFeed({ stopped: stopped("unknown") });
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const chat = newChatPage(app.page);
    const failed = app.page.getByText("That didn’t work. Please try again.");
    feed.answer(() => ({ status: "refused", reason: "failed" }));
    await chat.retry.click();
    await expect(failed).toBeVisible();
    await expect(chat.notice).toHaveCount(1);
    await app.page.screenshot({ path: testInfo.outputPath("retry-failed.png") });

    feed.answer(null);
    await chat.retry.click();
    feed.startReply([message], "You rode easy.");
    await expect(chat.notice).toHaveCount(0);
    feed.finishReply();
    await expect(chat.coachMessages).toContainText(["You rode easy."]);
    await expect(failed).toHaveCount(0);
    await expect(app.page.getByRole("alert")).toHaveCount(0);
  } finally {
    await app.close();
  }
});

const refused = (
  provider: "deepseek" | "openai" | "anthropic" | "openrouter",
  failure: "auth" | "billing" | "model",
): Partial<ChatState> => ({ sending: { kind: "ai-refused", failure, provider } });

const FAILURES: readonly {
  readonly state: Partial<ChatState>;
  readonly says: string;
  readonly fixes: readonly string[];
}[] = [
  {
    state: refused("deepseek", "auth"),
    says: "DeepSeek didn’t accept this key.",
    fixes: ["Sign in free with OpenRouter", "Edit key"],
  },
  {
    state: refused("openai", "billing"),
    says: "This OpenAI key has no API credit.",
    fixes: ["Sign in with ChatGPT", "Sign in free with OpenRouter", "Add API credit"],
  },
  {
    state: refused("anthropic", "billing"),
    says: "This Anthropic key has no API credit.",
    fixes: ["Sign in free with OpenRouter", "Add API credit"],
  },
  {
    state: refused("openrouter", "billing"),
    says: "This OpenRouter key has no credits.",
    fixes: ["Add credits"],
  },
  {
    state: refused("deepseek", "model"),
    says: "The chosen model isn’t available.",
    fixes: ["Pick another model"],
  },
  {
    state: { stopped: stopped("rate_limit") },
    says: "This key is being limited right now, so try again in a few minutes.",
    fixes: ["Retry", "Discard"],
  },
  {
    state: { stopped: stopped("provider-down") },
    says: "The model provider is having trouble — try again in a few minutes.",
    fixes: ["Retry", "Discard"],
  },
  {
    state: { stopped: stopped("subscription-signed-out") },
    says: "Your ChatGPT sign-in is no longer valid.",
    fixes: ["Sign in again", "Retry", "Discard"],
  },
  {
    state: { stopped: stopped("openrouter-free-data-policy") },
    says: "OpenRouter’s privacy settings block its free models.",
    fixes: ["Open privacy settings", "Add credits", "Retry", "Discard"],
  },
  {
    state: { stopped: stopped("provider-refused") },
    says: "ChatGPT refused this request.",
    fixes: ["Choose another AI", "Retry", "Discard"],
  },
  {
    state: { stopped: stopped("model-unavailable") },
    says: "The chosen model isn’t available.",
    fixes: ["Pick another model", "Retry", "Discard"],
  },
  {
    state: { stopped: stopped("unknown") },
    says: "The coach couldn’t respond.",
    fixes: ["Retry", "Discard", "Choose another AI"],
  },
];

base(
  "each provider failure says what went wrong and what to do",
  async ({ playwright }, testInfo) => {
    const feed = createNewChatFeed();
    const app = await openFakeCoachChat({
      playwright,
      testInfo,
      feed,
      onRequest: (request) =>
        request.method === "getRuntimeConfig"
          ? chatRpcDefault(request).map((line) => line.replace("codex-agent", "openai-codex"))
          : undefined,
    });
    try {
      const { notice, box } = newChatPage(app.page);
      for (const { state, says, fixes } of FAILURES) {
        feed.show({ stopped: null, sending: { kind: "ready", capReachedUsd: null }, ...state });
        await expect(notice).toContainText(says);
        await expect(notice).toHaveRole("alert");
        const fix = notice.getByRole("button", {
          name: /^(?!About|How|ChatGPT plans|Claude plans)/u,
        });
        await expect(fix.or(notice.getByRole("link"))).toHaveText([...fixes]);
        await nothingShowsTwice(app.page, says);
        await expect(box).toBeEnabled();
      }
    } finally {
      await app.close();
    }
  },
);

base("the spend limit shows once", async ({ playwright }, testInfo) => {
  const opensAt = "1998-08-27T00:00:00.000Z";
  const feed = createNewChatFeed({ sending: { kind: "spend-cap", capUsd: 0.5, opensAt } });
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const chat = newChatPage(app.page);
    await chat.say(ASKED);
    await chat.say(LATER);
    await expect(chat.waitingItems).toHaveCount(2);
    await nothingShowsTwice(app.page, "You’ve reached today’s $0.50 spend cap");
    await nothingShowsTwice(app.page, "Sends tomorrow, or when you raise the spend cap.");
    await app.page.screenshot({ path: testInfo.outputPath("spend-limit.png") });

    feed.show({ sending: { kind: "ready", capReachedUsd: 0.5 } });
    await expect(chat.notice).toContainText("but you can keep chatting");
    await nothingShowsTwice(app.page, "You’ve reached today’s $0.50 spend cap");
  } finally {
    await app.close();
  }
});
