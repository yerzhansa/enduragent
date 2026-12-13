import { expect, test, type Page } from "@playwright/test";
import type { ChatState, TimelinePageItem } from "@enduragent/coach-contract";
import { openFakeCoachChat, type HiddenChatApp } from "../helpers/hidden-chat-app.js";
import {
  createNewChatFeed,
  readyFile,
  turnItem,
  type NewChatFeed,
} from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";

const QUESTION = "Choose tomorrow’s priority";

const asked: TimelinePageItem = {
  seq: 2,
  localDay: "1998-08-26",
  entry: {
    kind: "decision-requested",
    recordedAt: "1998-08-26T08:01:00.000Z",
    athleteText: "What should tomorrow look like?",
    decision: {
      status: "unanswered",
      decisionId: "q1",
      chatId: "desktop",
      messageId: "m1",
      question: QUESTION,
      options: [
        {
          id: "rest",
          label: "Prioritize recovery",
          description: "Choose an easy day.",
          recommended: true,
          consequence: "Easy day.",
        },
        {
          id: "tempo",
          label: "Keep tempo",
          description: "Keep the planned workout.",
          recommended: false,
          consequence: "Tempo stays.",
        },
      ],
    },
  },
};

const OPEN: Partial<ChatState> = {
  items: [turnItem(1, "Hi", "Hello"), asked],
  question: { questionId: "q1", entrySeq: 2, answer: "open", optionId: null },
};

const card = (page: Page) => page.getByRole("region", { name: QUESTION });
const option = (page: Page, name: RegExp) => card(page).getByRole("button", { name });
const answers = (feed: NewChatFeed) =>
  feed.actions.filter(({ kind }) => kind === "answer-option" || kind === "skip-question");

async function withQuestion(
  run: (app: HiddenChatApp, feed: NewChatFeed) => Promise<void>,
  playwright: Parameters<Parameters<typeof test>[2]>[0]["playwright"],
  testInfo: Parameters<Parameters<typeof test>[2]>[1],
): Promise<void> {
  const feed = createNewChatFeed(OPEN);
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    await expect(card(app.page)).toBeVisible();
    await run(app, feed);
  } finally {
    await app.close();
  }
}

test("one click saves the answer and the Coach continues", async ({ playwright }, testInfo) => {
  await withQuestion(
    async (app, feed) => {
      await app.page.screenshot({ path: testInfo.outputPath("open.png") });
      await option(app.page, /Keep tempo/u).click();
      await expect
        .poll(() => answers(feed))
        .toEqual([{ kind: "answer-option", questionId: "q1", optionId: "tempo" }]);
      feed.show({
        question: { questionId: "q1", entrySeq: 2, answer: "option-waiting", optionId: "tempo" },
      });
      await expect(card(app.page)).toContainText("Continuing with your choice…");
      await expect(option(app.page, /Keep tempo/u)).toHaveAttribute("aria-pressed", "true");
      await expect(card(app.page).getByRole("button", { name: "Skip question" })).toBeDisabled();
    },
    playwright,
    testInfo,
  );
});

test("a typed message, also about something else, is saved as the answer", async ({
  playwright,
}, testInfo) => {
  await withQuestion(
    async (app, feed) => {
      const chat = newChatPage(app.page);
      await chat.say("Is 60 g of carbs an hour enough?");
      await expect
        .poll(() => feed.actions.filter(({ kind }) => kind === "send"))
        .toEqual([
          expect.objectContaining({
            text: "Is 60 g of carbs an hour enough?",
            seenQuestionId: "q1",
          }),
        ]);
      feed.show({
        question: { questionId: "q1", entrySeq: 2, answer: "message-waiting", optionId: null },
      });
      await expect(chat.log).toContainText(`Answered in your message · ${QUESTION}`);
      await expect(card(app.page)).toHaveCount(0);
    },
    playwright,
    testInfo,
  );
});

test("a long answer with a file goes as one message", async ({ playwright }, testInfo) => {
  await withQuestion(
    async (app, feed) => {
      const chat = newChatPage(app.page);
      feed.showDraft("", [readyFile("notes", "training-notes.pdf")]);
      await expect(app.page.locator('[data-chat-attachment="training-notes.pdf"]')).toBeVisible();
      const long = `Something in between, maybe 45 minutes easy. ${"Here are my notes. ".repeat(150)}`;
      await chat.box.fill(long);
      await chat.box.press("Enter");
      await expect
        .poll(() => feed.actions.filter(({ kind }) => kind === "send"))
        .toEqual([
          expect.objectContaining({
            text: long.trim(),
            attachmentIds: ["notes"],
            seenQuestionId: "q1",
          }),
        ]);
    },
    playwright,
    testInfo,
  );
});

test("Escape and number keys outside the card leave the question open", async ({
  playwright,
}, testInfo) => {
  await withQuestion(
    async (app, feed) => {
      const chat = newChatPage(app.page);
      await chat.box.click();
      await app.page.keyboard.press("Escape");
      await app.page.keyboard.press("1");
      await chat.log.focus();
      await app.page.keyboard.press("2");
      await app.page.keyboard.press("Escape");
      await expect(card(app.page)).toBeVisible();
      expect(answers(feed)).toEqual([]);
      await expect(chat.box).toHaveValue("1");
    },
    playwright,
    testInfo,
  );
});

test("an open question is still open after a restart", async ({ playwright }, testInfo) => {
  await withQuestion(
    async (app) => {
      await app.page.reload();
      await expect(option(app.page, /Prioritize recovery/u)).toBeEnabled();
      await expect(option(app.page, /Keep tempo/u)).toBeEnabled();
    },
    playwright,
    testInfo,
  );
});

test("Escape inside the card and Skip close it as skipped", async ({ playwright }, testInfo) => {
  await withQuestion(
    async (app, feed) => {
      await option(app.page, /Keep tempo/u).focus();
      await app.page.keyboard.press("Escape");
      await expect.poll(() => answers(feed)).toEqual([{ kind: "skip-question", questionId: "q1" }]);
      await card(app.page).getByRole("button", { name: "Skip question" }).click();
      await expect.poll(() => answers(feed)).toHaveLength(2);
      feed.show({
        question: null,
        items: [
          ...feed.state().items,
          {
            seq: 3,
            localDay: "1998-08-26",
            entry: {
              kind: "decision-skipped",
              recordedAt: "1998-08-26T08:02:00.000Z",
              decisionId: "q1",
            },
          },
        ],
      });
      await expect(newChatPage(app.page).log).toContainText(`Question skipped · ${QUESTION}`);
    },
    playwright,
    testInfo,
  );
});
