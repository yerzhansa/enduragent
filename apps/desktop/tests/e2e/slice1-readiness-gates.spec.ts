import { expect, test } from "@playwright/test";
import type { ChatState, TimelinePageItem } from "@enduragent/coach-contract";
import { openFakeCoachChat } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed, type NewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";

const RECOVERY_TEXT = "Check Tuesday intervals before race week.";
const REMOVABLE_TEXT = "Actually skip this follow-up question.";
const QUESTION = "Choose tomorrow’s priority.";

const NO_AI_RECOVERY: Partial<ChatState> = {
  sending: { kind: "no-ai" },
  stopped: {
    turnId: "turn-interrupted-1",
    messages: [{ messageId: "msg-retry-1", text: RECOVERY_TEXT, attachments: [] }],
    text: "",
    reason: "app-closed",
  },
  waiting: [
    {
      kind: "message",
      submissionId: "sub-remove-2",
      text: REMOVABLE_TEXT,
      attachments: [],
      answersQuestionId: null,
    },
  ],
};

const asked: TimelinePageItem = {
  seq: 1,
  localDay: "1998-08-26",
  entry: {
    kind: "decision-requested",
    recordedAt: "1998-08-26T08:01:00.000Z",
    athleteText: "What should tomorrow look like?",
    decision: {
      status: "unanswered",
      decisionId: "decision-no-ai-1",
      chatId: "desktop",
      messageId: "msg-decision-1",
      question: QUESTION,
      options: [
        {
          id: "recovery",
          label: "Prioritize recovery",
          description: "Choose an easy day.",
          recommended: true,
          consequence: "Tomorrow becomes a recovery day.",
        },
        {
          id: "tempo",
          label: "Keep tempo",
          description: "Keep the planned workout.",
          recommended: false,
          consequence: "Tomorrow keeps tempo.",
        },
      ],
    },
  },
};

const NO_AI_QUESTION: Partial<ChatState> = {
  sending: { kind: "no-ai" },
  items: [asked],
  question: { questionId: "decision-no-ai-1", entrySeq: 1, answer: "open", optionId: null },
};

const kinds = (feed: NewChatFeed) => feed.actions.map(({ kind }) => kind);

test.describe("Slice 1 readiness gates without AI", () => {
  test("disables Retry message while Remove still clears a queued message with no AI connected", async ({
    playwright,
  }, testInfo) => {
    const feed = createNewChatFeed(NO_AI_RECOVERY);
    const app = await openFakeCoachChat({ playwright, testInfo, feed });
    try {
      const { page } = app;
      const chat = newChatPage(page);
      await expect(chat.waiting, "queued message is visible in tray").toContainText(REMOVABLE_TEXT);
      await page.screenshot({ path: testInfo.outputPath("before-remove.png") });

      await expect(
        chat.retry,
        "Notice Retry message button must be disabled when no AI is connected",
      ).toBeDisabled({ timeout: 2_000 });
      await expect(
        chat.discard,
        "Discard button must stay enabled when no AI is connected",
      ).toBeEnabled({ timeout: 2_000 });

      const remove = chat.waiting.getByRole("button", { name: "Remove queued message 1" });
      await expect(remove, "Remove must stay enabled when no AI is connected").toBeEnabled({
        timeout: 2_000,
      });
      await remove.click();
      await expect(chat.waiting, "removing the queued message clears the tray").toHaveCount(0);
      expect(kinds(feed), "the Remove reaches the coach process").toContain("remove");
      expect(kinds(feed), "no retry fires without AI").not.toContain("retry");
      await page.screenshot({ path: testInfo.outputPath("after-remove.png") });
    } finally {
      await app.close();
    }
  });

  test("disables Coach decision answer options while Skip still works with no AI connected", async ({
    playwright,
  }, testInfo) => {
    const feed = createNewChatFeed(NO_AI_QUESTION);
    feed.answer((action) => {
      if (action.kind !== "skip-question") return undefined;
      const skipped: TimelinePageItem = {
        seq: 2,
        localDay: "1998-08-26",
        entry: {
          kind: "decision-skipped",
          recordedAt: "1998-08-26T08:02:00.000Z",
          decisionId: action.questionId,
        },
      };
      feed.show({ question: null, items: [...feed.state().items, skipped] });
      return { status: "accepted" };
    });
    const app = await openFakeCoachChat({ playwright, testInfo, feed });
    try {
      const { page } = app;
      const option = page.getByRole("button", { name: /Prioritize recovery/u });
      await expect(option, "Coach decision card is visible").toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("decision-no-ai.png") });

      await expect(
        option,
        "Decision answer options must be disabled when no AI is connected",
      ).toBeDisabled({ timeout: 2_000 });

      const skip = page.getByRole("button", { name: "Skip question" });
      await expect(skip, "Skip question stays enabled without AI").toBeEnabled();
      await skip.click();
      await expect(option, "skipping closes the unanswered decision card").toHaveCount(0);
      await expect(newChatPage(page).log).toContainText(`Question skipped · ${QUESTION}`);
      expect(kinds(feed), "no answer fires without AI").not.toContain("answer-option");
      expect(kinds(feed)).toContain("skip-question");
      await page.screenshot({ path: testInfo.outputPath("decision-skipped.png") });
    } finally {
      await app.close();
    }
  });
});
