import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { openFakeCoachChat } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";

const CREDITS_COPY = "This OpenRouter key has no credits.";
const PROMPT = "How long should Saturday's endurance ride be?";
const REPLY = "Plan about two hours at an easy, conversational effort.";

test("offers Add credits when OpenRouter has no credits and keeps the message to send again", async ({
  playwright,
}, testInfo) => {
  const externalUrls = testInfo.outputPath("external-urls.log");
  const feed = createNewChatFeed({
    sending: { kind: "ai-refused", failure: "billing", provider: "openrouter" },
  });
  const app = await openFakeCoachChat({
    playwright,
    testInfo,
    feed,
    launch: {
      extraEnv: {
        ENDURAGENT_ACCEPTANCE_OPENROUTER_AUTHORIZE_LOG: externalUrls,
        LANG: "en_US.UTF-8",
        TZ: "UTC",
      },
    },
  });
  try {
    const chat = newChatPage(app.page);
    await chat.say(PROMPT);
    await expect(chat.notice).toContainText(CREDITS_COPY);
    await expect(app.page.getByText(CREDITS_COPY, { exact: true })).toHaveCount(1);
    await expect(chat.athleteMessages).toContainText([PROMPT]);
    await expect(chat.box).toHaveValue("");

    await chat.notice.getByRole("button", { name: "Add credits" }).click();
    await expect
      .poll(() => readFile(externalUrls, "utf8").catch(() => ""))
      .toBe("https://openrouter.ai/settings/credits\n");
    await expect(chat.notice).toBeVisible();
    expect(feed.actions.filter(({ kind }) => kind === "send")).toHaveLength(1);

    const messages = [{ messageId: "m1", text: PROMPT, attachments: [] }];
    feed.show({ sending: { kind: "ready", capReachedUsd: null }, waiting: [] });
    feed.startReply(messages);
    feed.finishReply(REPLY);
    await expect(chat.coachMessages.getByText(REPLY, { exact: true })).toBeVisible();
    await expect(chat.athleteMessages).toHaveCount(1);
    await expect(chat.notice).toHaveCount(0);
  } finally {
    await app.close();
  }
});
