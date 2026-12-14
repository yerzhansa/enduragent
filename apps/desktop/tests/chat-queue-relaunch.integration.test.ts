import { createServer } from "node:net";
import type { ChatAction, ChatState, WaitingItem } from "@enduragent/coach-contract";
import { chromium, type Browser } from "@playwright/test";
import { afterEach, describe, expect, it } from "vitest";
import { launchDesktopFixture, type RunningDesktopFixture } from "./helpers/desktop-fixture.js";
import { chatRpcDefault, type ChatRpcRequest } from "./helpers/hidden-chat-app.js";
import { createNewChatFeed, type NewChatFeed } from "./helpers/new-chat-feed.js";
import { newChatPage } from "./helpers/new-chat-page.js";

const hasLoopback = await new Promise<boolean>((resolveAvailability) => {
  const server = createServer();
  server.once("error", () => resolveAvailability(false));
  server.listen({ host: "127.0.0.1", port: 0 }, () => {
    server.close(() => resolveAvailability(true));
  });
});

const token = "q".repeat(43);
const ASKED = "Recheck the recovery ride before Tuesday.";
const ANSWERED = "The recovery ride stayed controlled throughout.";
const REMOVED = "Remove this saved pacing note.";
const LATER = "Explain the pacing change after recovery.";
const COMMAND = "/review";
const WAITING = [REMOVED, LATER, COMMAND];

const messageId = (text: string): string => `submission-${[ASKED, ...WAITING].indexOf(text)}`;
const waitingItem = (text: string): WaitingItem => ({
  kind: "message",
  submissionId: messageId(text),
  text,
  attachments: [],
  answersQuestionId: null,
});
const STOPPED: Pick<ChatState, "stopped" | "waiting"> = {
  stopped: {
    turnId: "turn-interrupted",
    messages: [{ messageId: messageId(ASKED), text: ASKED, attachments: [] }],
    text: "",
    reason: "app-closed",
  },
  waiting: WAITING.map(waitingItem),
};

const fixtures: RunningDesktopFixture[] = [];
const browsers: Browser[] = [];

async function launch(feed: NewChatFeed, beforeAnswer: (method: string) => void | Promise<void>) {
  const fixture = await launchDesktopFixture({
    script: {
      async onRequest(value) {
        const request = value as ChatRpcRequest;
        await beforeAnswer(request.method);
        return chatRpcDefault(request);
      },
    },
    token,
    chatFeed: feed,
    width: 1180,
    height: 820,
    colorScheme: "light",
    reducedMotion: true,
    routeChatAttachmentComposer: true,
  });
  fixtures.push(fixture);
  return fixture;
}

async function open(fixture: RunningDesktopFixture) {
  const browser = await chromium.connectOverCDP(fixture.remoteDebuggingUrl);
  browsers.push(browser);
  const page = browser
    .contexts()[0]
    ?.pages()
    .find((entry) => entry.url().startsWith("enduragent://app/"));
  if (page === undefined) throw new Error("the app window is missing");
  const chat = newChatPage(page);
  await chat.box.waitFor();
  return {
    ...chat,
    shell: page.locator("[data-shell]"),
    waitingTexts: async () => {
      const items = await chat.waitingItems.allInnerTexts();
      return WAITING.filter((text) => items.some((item) => item.includes(text)));
    },
    remove: chat.waitingItems
      .filter({ hasText: REMOVED })
      .getByRole("button", { name: /^Remove/u }),
  };
}

const answersOf = (feed: NewChatFeed): ChatAction[] =>
  feed.actions.filter(({ kind }) => kind !== "recheck-ai");

afterEach(async () => {
  await Promise.all(browsers.splice(0).map((browser) => browser.close()));
  await Promise.all(fixtures.splice(0).map((fixture) => fixture.close()));
});

describe.skipIf(
  (process.platform !== "darwin" && process.env.ENDURAGENT_LINUX_DESKTOP_TESTS !== "1") ||
    !hasLoopback,
)("waiting messages after the app starts again", () => {
  it("shows the stopped message and the waiting messages, and sends nothing until Retry", async () => {
    const feed = createNewChatFeed();
    const fixture = await launch(feed, () => undefined);
    const first = await open(fixture);
    await first.log.getByText("Try asking").waitFor();
    expect(await first.waiting.count()).toBe(0);

    await fixture.relaunch(() => feed.show(STOPPED));
    const restored = await open(fixture);
    await restored.waiting.waitFor();
    await expect.poll(restored.waitingTexts).toEqual(WAITING);
    expect(await restored.athleteMessages.allInnerTexts()).toEqual([
      expect.stringContaining(ASKED),
    ]);
    expect(await restored.retry.isEnabled()).toBe(true);
    expect(answersOf(feed)).toEqual([]);

    feed.answer(({ kind }) =>
      kind === "remove" ? { status: "refused", reason: "failed" } : undefined,
    );
    await restored.remove.click();
    await restored.waiting.getByRole("alert").waitFor();
    expect(await restored.waitingTexts()).toEqual(WAITING);

    feed.answer(null);
    await restored.remove.click();
    await expect.poll(restored.waitingTexts).toEqual([LATER, COMMAND]);
    const removal = { kind: "remove", submissionId: messageId(REMOVED) };
    expect(answersOf(feed)).toEqual([removal, removal]);

    feed.answer(({ kind }) => {
      if (kind !== "retry") return undefined;
      feed.startReply(STOPPED.stopped?.messages ?? []);
      feed.finishReply(ANSWERED);
      return { status: "accepted" };
    });
    await restored.retry.click();
    await restored.coachMessages.getByText(ANSWERED).waitFor();
    expect(await restored.notice.count()).toBe(0);
    expect(await restored.athleteMessages.filter({ hasText: ASKED }).count()).toBe(1);
    const answered = answersOf(feed);
    expect(answered).toHaveLength(3);

    await fixture.relaunch();
    const again = await open(fixture);
    await again.coachMessages.getByText(ANSWERED).waitFor();
    expect(await again.athleteMessages.filter({ hasText: ASKED }).count()).toBe(1);
    expect(answersOf(feed)).toEqual(answered);

    expect(await fixture.close()).toEqual({ livePids: [], listenerCount: 0 });
  }, 120_000);

  it("keeps Remove and Retry working while the setup is still being read", async () => {
    const feed = createNewChatFeed(STOPPED);
    let releaseSetup = (): void => undefined;
    const setupRead = new Promise<void>((resolve) => {
      releaseSetup = resolve;
    });
    const fixture = await launch(feed, (method) =>
      method === "getSetupStatus" ? setupRead : undefined,
    );
    try {
      const chat = await open(fixture);
      await chat.waiting.waitFor();
      await expect.poll(chat.waitingTexts).toEqual(WAITING);
      await chat.remove.click();
      await expect.poll(chat.waitingTexts).toEqual([LATER, COMMAND]);
      await chat.retry.click();
      await expect.poll(() => answersOf(feed).map(({ kind }) => kind)).toEqual(["remove", "retry"]);
      expect(await chat.shell.getAttribute("data-onboarding")).toBe("pending");
    } finally {
      releaseSetup();
    }
  }, 60_000);
});
