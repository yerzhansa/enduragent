import type { ChatState } from "@enduragent/coach-contract";
import { expect, test as base, type Page } from "@playwright/test";
import type { RunningDesktopFixture } from "./desktop-fixture.js";
import { openFakeCoachChat } from "./hidden-chat-app.js";
import { createNewChatFeed, type NewChatFeed } from "./new-chat-feed.js";
import { newChatPage, type NewChatPage } from "./new-chat-page.js";

export interface FakeCoachChat extends NewChatPage {
  readonly page: Page;
  readonly fixture: RunningDesktopFixture;
  readonly feed: NewChatFeed;
  ask(message: string, written?: string): Promise<void>;
}

type FakeCoachOptions = Pick<Parameters<typeof openFakeCoachChat>[0], "onRequest" | "launch">;

export function fakeCoachTest(start: Partial<ChatState> = {}, options: FakeCoachOptions = {}) {
  return base.extend<{ chat: FakeCoachChat }>({
    chat: async ({ playwright }, use, testInfo) => {
      const feed = createNewChatFeed(start);
      const app = await openFakeCoachChat({ playwright, testInfo, feed, ...options });
      const { page, fixture } = app;
      const chat = newChatPage(page);
      try {
        await use({
          ...chat,
          page,
          fixture,
          feed,
          async ask(message, written) {
            await chat.say(message);
            await expect.poll(() => feed.state().waiting.length).toBeGreaterThan(0);
            const messages = feed.state().waiting.flatMap((item) => {
              if (item.kind !== "message") return [];
              const { submissionId, text, attachments } = item;
              return [{ messageId: submissionId, text, attachments }];
            });
            feed.startReply(messages, written);
          },
        });
      } finally {
        await app.close();
      }
    },
  });
}
