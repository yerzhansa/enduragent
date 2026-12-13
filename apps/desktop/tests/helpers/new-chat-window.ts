import { createServer } from "node:net";
import { chromium, type Browser, type Page } from "@playwright/test";
import { launchDesktopFixture, type RunningDesktopFixture } from "./desktop-fixture.js";
import { chatRpcDefault, type ChatRpcRequest } from "./hidden-chat-app.js";
import type { NewChatFeed } from "./new-chat-feed.js";
import { newChatPage, type NewChatPage } from "./new-chat-page.js";

export const hasLoopback = await new Promise<boolean>((resolveAvailability) => {
  const server = createServer();
  server.once("error", () => resolveAvailability(false));
  server.listen({ host: "127.0.0.1", port: 0 }, () => {
    server.close(() => resolveAvailability(true));
  });
});

export const runsDesktop =
  (process.platform === "darwin" || process.env.ENDURAGENT_LINUX_DESKTOP_TESTS === "1") &&
  hasLoopback;

type Answer = (
  request: ChatRpcRequest,
) => readonly string[] | undefined | Promise<readonly string[] | undefined>;

export interface NewChatWindows {
  launch(input: {
    readonly feed: NewChatFeed;
    readonly token: string;
    readonly onRequest?: Answer;
    readonly launch?: Partial<Parameters<typeof launchDesktopFixture>[0]>;
  }): Promise<RunningDesktopFixture>;
  open(fixture: RunningDesktopFixture): Promise<NewChatPage & { readonly page: Page }>;
  close(): Promise<void>;
}

export function newChatWindows(): NewChatWindows {
  const fixtures: RunningDesktopFixture[] = [];
  const browsers: Browser[] = [];
  const media = new WeakMap<RunningDesktopFixture, Parameters<Page["emulateMedia"]>[0]>();
  return {
    async launch({ feed, token, onRequest, launch }) {
      const options = {
        width: 1180,
        height: 820,
        colorScheme: "light",
        reducedMotion: true,
        hidden: true,
        routeChatAttachmentComposer: true,
        ...launch,
      } as const;
      const fixture = await launchDesktopFixture({
        ...options,
        script: {
          async onRequest(value) {
            const request = value as ChatRpcRequest;
            return (await onRequest?.(request)) ?? chatRpcDefault(request);
          },
        },
        token,
        newChat: feed,
      });
      fixtures.push(fixture);
      const reducedMotion = options.reducedMotion ? "reduce" : "no-preference";
      media.set(fixture, { colorScheme: options.colorScheme, reducedMotion });
      return fixture;
    },
    async open(fixture) {
      const browser = await chromium.connectOverCDP(fixture.remoteDebuggingUrl);
      browsers.push(browser);
      const page = browser
        .contexts()[0]
        ?.pages()
        .find((entry) => entry.url().startsWith("enduragent://app/"));
      if (page === undefined) throw new Error("the app window is missing");
      // Playwright resets the emulated media of a page that it joins.
      await page.emulateMedia(media.get(fixture) ?? {});
      const chat = newChatPage(page);
      await chat.box.waitFor();
      return { ...chat, page };
    },
    async close() {
      await Promise.all(browsers.splice(0).map((browser) => browser.close()));
      await Promise.all(fixtures.splice(0).map((fixture) => fixture.close()));
    },
  };
}
