import type { ChatAction, ChatState, TimelinePageItem } from "@enduragent/coach-contract";
import type { Page } from "@playwright/test";
import { afterEach, describe, expect, it } from "vitest";
import { rpcReply, type ChatRpcRequest } from "./helpers/hidden-chat-app.js";
import { createNewChatFeed, type NewChatFeed } from "./helpers/new-chat-feed.js";
import type { NewChatPage } from "./helpers/new-chat-page.js";
import { newChatWindows, runsDesktop } from "./helpers/new-chat-window.js";

const token = "d".repeat(43);
const QUESTION = "Which priority should guide the next workout?";
const ATHLETE_TEXT = "Help me choose the next workout priority.";
const PARTIAL = "Recovery comes first, so";
const COMPLETED = "Tomorrow stays an easy spin to protect recovery.";
const CONSEQUENCE = "The next workout stays controlled.";
const OPTION = /Protect recovery/u;

const asked: TimelinePageItem = {
  seq: 1,
  localDay: "1998-08-24",
  entry: {
    kind: "decision-requested",
    recordedAt: "1998-08-24T08:00:00.000Z",
    athleteText: ATHLETE_TEXT,
    decision: {
      status: "unanswered",
      decisionId: "decision-continuation",
      chatId: "desktop",
      messageId: "message-decision-continuation",
      question: QUESTION,
      options: [
        {
          id: "recovery",
          label: "Protect recovery",
          description: "Keep the next session controlled.",
          recommended: true,
          consequence: CONSEQUENCE,
        },
        {
          id: "progress",
          label: "Progress intensity",
          description: "Add more work if recovery supports it.",
          recommended: false,
          consequence: "The next workout adds intensity.",
        },
      ],
    },
  },
};

const OPEN: Partial<ChatState> = {
  items: [asked],
  question: { questionId: "decision-continuation", entrySeq: 1, answer: "open", optionId: null },
};
const CHOSEN: Partial<ChatState> = {
  question: {
    questionId: "decision-continuation",
    entrySeq: 1,
    answer: "option-waiting",
    optionId: "recovery",
  },
};

function continued(turnId: string): Partial<ChatState> {
  const at = "1998-08-24T08:05:00.000Z";
  return {
    question: null,
    items: [
      asked,
      {
        seq: 2,
        localDay: "1998-08-24",
        entry: {
          kind: "decision-answered",
          recordedAt: at,
          decisionId: "decision-continuation",
          answer: { kind: "option", optionId: "recovery" },
          consequence: CONSEQUENCE,
          continuationId: "continuation-1",
        },
      },
      {
        seq: 3,
        localDay: "1998-08-24",
        entry: {
          kind: "decision-continuation-completed",
          recordedAt: at,
          completedAt: at,
          decisionId: "decision-continuation",
          continuationId: "continuation-1",
          turnId,
          coachText: COMPLETED,
        },
      },
    ],
  };
}

const card = (page: Page) => page.getByRole("region", { name: QUESTION });
const kindsOf = (feed: NewChatFeed): ChatAction["kind"][] =>
  feed.actions.filter(({ kind }) => kind !== "recheck-ai").map(({ kind }) => kind);

async function readCompleted(chat: NewChatPage & { readonly page: Page }) {
  await chat.coachMessages.getByText(COMPLETED).waitFor();
  return {
    partialCount: await chat.coachMessages.filter({ hasText: PARTIAL }).count(),
    completedCount: await chat.coachMessages.filter({ hasText: COMPLETED }).count(),
    athlete: await chat.athleteMessages.allInnerTexts(),
    choice: await chat.log.getByText(`Answered · ${QUESTION}: Protect recovery`).count(),
    openOptions: await card(chat.page).getByRole("button", { name: OPTION }).count(),
    retryCount: await chat.retry.count(),
    noticeCount: await chat.notice.count(),
    boxEnabled: await chat.box.isEnabled(),
  };
}

async function deleteOlderHistory(page: Page): Promise<string> {
  await page.getByRole("navigation", { name: "Main navigation" }).getByText("Settings").click();
  const row = page.locator("[data-conversation-history]");
  await row.getByRole("button", { name: "Delete history…" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete conversation history?" });
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  const said = dialog
    .or(row)
    .getByText(/History deleted\.|then try again\./u)
    .first();
  await said.waitFor();
  const text = (await said.innerText()).trim();
  if (await dialog.isVisible()) await page.keyboard.press("Escape");
  await page.getByRole("navigation", { name: "Main navigation" }).getByText("Coach").click();
  return text;
}

const windows = newChatWindows();

afterEach(() => windows.close());

describe.skipIf(!runsDesktop)("Chat decision continuation relaunch", () => {
  it("stops, restores, reconnects, and completes one durable decision continuation", async () => {
    const feed = createNewChatFeed(OPEN);
    let turnId = "";
    feed.answer((action) => {
      if (action.kind === "answer-option") {
        feed.show(CHOSEN);
        turnId = feed.startReply([], PARTIAL);
      }
      if (action.kind === "retry") {
        feed.startReply([]);
        feed.show({ reply: null, ...continued(action.turnId) });
      }
      return undefined;
    });
    const fixture = await windows.launch({ feed, token });
    const chat = await windows.open(fixture);

    await card(chat.page).waitFor();
    expect({
      questionCount: await card(chat.page).count(),
      recommendedCount: await card(chat.page).getByText("Recommended").count(),
      sendEnabled: await chat.send.isEnabled(),
      boxEnabled: await chat.box.isEnabled(),
    }).toEqual({ questionCount: 1, recommendedCount: 1, sendEnabled: false, boxEnabled: true });

    await card(chat.page).getByRole("button", { name: OPTION }).click();
    await chat.coachMessages.getByText(PARTIAL).waitFor();
    expect({
      partialCount: await chat.coachMessages.filter({ hasText: PARTIAL }).count(),
      stopCount: await chat.stop.count(),
      continuing: await card(chat.page).getByText("Continuing with your choice…").count(),
      choice: await chat.log.getByText(`Answered · ${QUESTION}`).count(),
    }).toEqual({ partialCount: 1, stopCount: 1, continuing: 1, choice: 0 });
    expect(feed.actions[0]).toEqual({
      kind: "answer-option",
      questionId: "decision-continuation",
      optionId: "recovery",
    });

    await chat.stop.click();
    await chat.retry.waitFor();
    expect({
      stoppedCopy: await chat.notice.getByText("Response stopped").count(),
      partialCount: await chat.coachMessages.filter({ hasText: PARTIAL }).count(),
      athlete: await chat.athleteMessages.allInnerTexts(),
      retryCount: await chat.retry.count(),
      discardCount: await chat.discard.count(),
      busyReplyCount: await chat.log.locator("[data-chat-reply]").count(),
    }).toEqual({
      stoppedCopy: 1,
      partialCount: 1,
      athlete: [expect.stringContaining(ATHLETE_TEXT)],
      retryCount: 1,
      discardCount: 1,
      busyReplyCount: 0,
    });
    expect(feed.actions[1]).toEqual({ kind: "stop", turnId });

    await fixture.relaunch(() => feed.failToOpen(true));
    const reopened = await windows.open(fixture);
    const problem = reopened.log.getByRole("alert");
    await problem.getByText("Couldn’t load earlier messages.").waitFor();
    expect({
      tryAgain: await problem.getByRole("button", { name: "Try again" }).count(),
      boxEnabled: await reopened.box.isEnabled(),
      sendEnabled: await reopened.send.isEnabled(),
      options: await card(reopened.page).count(),
    }).toEqual({ tryAgain: 1, boxEnabled: true, sendEnabled: false, options: 0 });
    expect(kindsOf(feed)).toEqual(["answer-option", "stop"]);

    feed.failToOpen(false);
    await problem.getByRole("button", { name: "Try again" }).click();
    await reopened.retry.waitFor();
    expect(await reopened.coachMessages.filter({ hasText: PARTIAL }).count()).toBe(1);
    await reopened.retry.click();
    const completed = await readCompleted(reopened);
    expect(completed).toEqual({
      // FR-006, #1473: Retry replaces the stopped reply.
      partialCount: 0,
      completedCount: 1,
      athlete: [expect.stringContaining(ATHLETE_TEXT)],
      choice: 1,
      openOptions: 0,
      retryCount: 0,
      noticeCount: 0,
      boxEnabled: true,
    });
    expect(feed.actions[2]).toEqual({ kind: "retry", turnId });

    await fixture.relaunch();
    expect(await readCompleted(await windows.open(fixture))).toEqual(completed);
    expect(kindsOf(feed)).toEqual(["answer-option", "stop", "retry"]);

    expect(await fixture.close()).toEqual({ livePids: [], listenerCount: 0 });
  }, 150_000);

  it("continues a failed saved choice after Delete history keeps the decision", async () => {
    const feed = createNewChatFeed(OPEN);
    let turnId = "";
    feed.answer((action) => {
      if (action.kind === "answer-option") {
        feed.show(CHOSEN);
        turnId = feed.startReply([]);
        feed.show({ reply: null, stopped: { turnId, messages: [], text: "", reason: "unknown" } });
      }
      if (action.kind === "retry") {
        feed.startReply([]);
        feed.show({ reply: null, stopped: null, ...continued(action.turnId) });
      }
      return undefined;
    });
    const deletes: unknown[] = [];
    const fixture = await windows.launch({
      feed,
      token,
      onRequest({ method, params }: ChatRpcRequest) {
        if (method !== "deleteConversationHistory") return undefined;
        deletes.push(params);
        const { stopped } = feed.state();
        return rpcReply(
          stopped === null
            ? { schemaVersion: 1, status: "deleted", deletedEntries: 0 }
            : { schemaVersion: 2, status: "refused", reason: "reply-stopped" },
        );
      },
    });
    const chat = await windows.open(fixture);

    await card(chat.page).getByRole("button", { name: OPTION }).click();
    await chat.retry.waitFor();
    expect({
      failed: await chat.notice.getByText("The coach couldn’t respond.").count(),
      retryCount: await chat.retry.count(),
      choice: await chat.log.getByText(`Answered · ${QUESTION}`).count(),
    }).toEqual({ failed: 1, retryCount: 1, choice: 0 });

    // FR-037: Delete history now waits for Retry or Discard and says so.
    expect(await deleteOlderHistory(chat.page)).toBe(
      "Choose Retry or Discard in Chat, then try again.",
    );
    await chat.retry.click();
    expect(await readCompleted(chat)).toMatchObject({
      completedCount: 1,
      choice: 1,
      retryCount: 0,
      boxEnabled: true,
    });

    expect(await deleteOlderHistory(chat.page)).toBe("History deleted.");
    expect(await readCompleted(chat)).toMatchObject({ completedCount: 1, choice: 1 });
    await chat.box.fill("Thanks.");
    expect(await chat.send.isEnabled()).toBe(true);
    expect(deletes).toEqual([{ scope: "older-than-90-days" }, { scope: "older-than-90-days" }]);
    expect(kindsOf(feed)).toEqual(["answer-option", "retry"]);

    expect(await fixture.close()).toEqual({ livePids: [], listenerCount: 0 });
  }, 150_000);
});
