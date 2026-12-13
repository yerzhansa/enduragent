import { expect, test, type Page } from "@playwright/test";
import type { ChatState } from "@enduragent/coach-contract";
import { openFakeCoachChat } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed, turnItem } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { card, CHANGE, withCard } from "../helpers/plan-change-feed.js";

const LATER_TALK = Array.from({ length: 30 }, (_, index) =>
  turnItem(index + 10, `Later question ${index + 1}`, `Later answer ${index + 1}`),
);

function busyScreen(): Partial<ChatState> {
  const plan = withCard(CHANGE);
  return {
    ...plan,
    items: [...(plan.items ?? []), ...LATER_TALK],
    stopped: {
      turnId: "t-stopped",
      messages: [{ messageId: "m-stopped", text: "And Sunday?", attachments: [] }],
      text: "",
      reason: "stopped",
    },
    sending: { kind: "ai-refused", failure: "auth", provider: "deepseek" },
    waiting: [
      {
        kind: "message",
        submissionId: "waiting-1",
        text: "One more thing",
        attachments: [],
        answersQuestionId: null,
      },
    ],
    waitingCards: [
      { seq: null, card: "plan-change" },
      { seq: 40, card: "question" },
      { seq: 41, card: "workout" },
    ],
  };
}

async function rowsOutsideTheConversation(page: Page): Promise<number> {
  return page.evaluate(() => {
    const chat = document.querySelector('section[aria-label="Coach"]');
    if (chat === null) throw new Error("Chat is not on the screen");
    const log = chat.querySelector('[role="log"]');
    const shown = (element: Element) => {
      const box = element.getBoundingClientRect();
      return box.height > 0 && box.width > 0;
    };
    const rows = [
      ...chat.querySelectorAll(
        ':scope > header, :scope > [role="region"], [data-chat-notice], .composer-shell, :scope > main > div > div > p',
      ),
    ];
    return rows.filter((row) => shown(row) && !(log?.contains(row) ?? false)).length;
  });
}

test("US6.1 US6.2 FR-024 FR-025 SC-003: N waiting opens the oldest card, one notice shows, and at most five rows sit outside the conversation", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed(busyScreen());
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const { page } = app;
    const line = page.getByRole("region", { name: "Waiting for you" });
    await expect(line).toContainText("3 waiting");
    await expect(newChatPage(page).notice).toHaveCount(1);
    expect(await rowsOutsideTheConversation(page)).toBeLessThanOrEqual(5);
    await page.screenshot({ path: testInfo.outputPath("calm-screen.png") });

    await newChatPage(page).log.evaluate((log) => log.scrollTo({ top: log.scrollHeight }));
    await line.getByRole("button", { name: "Review the oldest of 3 waiting" }).click();
    await expect(card(page)).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath("oldest-card.png") });
  } finally {
    await app.close();
  }
});
