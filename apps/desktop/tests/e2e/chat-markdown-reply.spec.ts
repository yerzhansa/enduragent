import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  chatRpcDefault,
  openHiddenChatApp,
  rpcReply,
  type ChatRpcRequest,
} from "../helpers/hidden-chat-app.js";

const TOKEN = "chat-markdown-reply-e2e-0123456789abcdefghi";
const CHAT_ID = "desktop";
const MESSAGE = "Give me easy rides and a checklist";
const HEADING = "Easy rides this week";
const REPLY_DELTAS = [
  `## ${HEADING}\n\n`,
  "- Coffee-stop spin\n",
  "-",
  " Flat riverside roll\n\n",
  "1. Check the format\n",
  "2. Check the list\n\n",
  "Read more at [example.com](https://example.com).",
] as const;
const LONG_REPLY_DELTAS = Array.from({ length: 40 }, (_, index) =>
  index % 8 === 0
    ? `## Block ${index / 8 + 1}\n\n`
    : `- Ride ${index} easy, keep cadence smooth and fuel every forty minutes.\n`,
);

type Pause = "after-dangling-marker" | "before-final";

function createCoach(
  pauses: ReadonlySet<Pause>,
  deltas: readonly string[] = REPLY_DELTAS,
  gapMs = 0,
) {
  const reply = deltas.join("");
  let revision = 0;
  let items: {
    readonly queuedMessageId: string;
    readonly messageId: string;
    readonly submissionId: string;
    readonly text: string;
    readonly kind: "ordinary";
    readonly attachmentIds: readonly string[];
    readonly restored: false;
  }[] = [];
  let claim: { readonly claimId: string; readonly queuedMessageIds: readonly string[] } | undefined;
  let turns = 0;
  const waiting = new Map<Pause, () => void>();
  const reached = new Set<Pause>();
  let released = false;
  const pause = async (name: Pause): Promise<void> => {
    if (released || !pauses.has(name)) return;
    await new Promise<void>((resolve) => {
      waiting.set(name, resolve);
      reached.add(name);
    });
  };
  const snapshot = () => ({
    schemaVersion: 1 as const,
    revision,
    items: items.map((item, position) => ({ ...item, position })),
  });

  return {
    reached: (name: Pause) => reached.has(name),
    resume(name: Pause) {
      waiting.get(name)?.();
      waiting.delete(name);
    },
    releaseAll() {
      released = true;
      for (const resolve of waiting.values()) resolve();
      waiting.clear();
    },
    script: {
      onRequest(value: unknown): readonly string[] {
        const request = value as ChatRpcRequest;
        switch (request.method) {
          case "getChatQueue":
            return rpcReply(snapshot());
          case "enqueueChatMessage": {
            const params = request.params as { submissionId: string; text: string };
            if (!items.some((item) => item.submissionId === params.submissionId)) {
              revision += 1;
              items.push({
                queuedMessageId: `queued-${revision}`,
                messageId: `message-${revision}`,
                submissionId: params.submissionId,
                text: params.text,
                kind: "ordinary",
                attachmentIds: [],
                restored: false,
              });
            }
            return rpcReply(snapshot());
          }
          case "hasSession":
            return rpcReply({ hasSession: turns > 0 });
          default:
            return chatRpcDefault(request);
        }
      },
      async onStreamRequest(value: unknown, emitFrame: (frame: string) => void): Promise<string> {
        const request = value as ChatRpcRequest;
        if (request.method !== "resumeChatQueue") {
          throw new Error(`Coach did not expect ${request.method}`);
        }
        if (claim !== undefined || items.length === 0) {
          return JSON.stringify({ snapshot: snapshot() });
        }
        turns += 1;
        const turnId = `turn-${turns}`;
        revision += 1;
        claim = {
          claimId: `claim-${turns}`,
          queuedMessageIds: items.map((item) => item.queuedMessageId),
        };
        emitFrame(JSON.stringify({ type: "turn-start", turnId, chatId: CHAT_ID }));
        for (const delta of deltas) {
          emitFrame(JSON.stringify({ type: "text_delta", turnId, delta }));
          if (delta === "-") await pause("after-dangling-marker");
          if (gapMs > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
        }
        await pause("before-final");
        emitFrame(JSON.stringify({ type: "final-text", turnId, text: reply }));
        items = [];
        claim = undefined;
        revision += 1;
        return JSON.stringify({ snapshot: snapshot(), response: { text: reply } });
      },
    },
  };
}

async function send(page: Page): Promise<void> {
  await page.getByRole("combobox", { name: "Message your coach" }).fill(MESSAGE);
  await page.getByRole("button", { name: "Send message" }).click();
}

function reply(page: Page): Locator {
  return page.locator(".chat-message--coach .chat-message__text").last();
}

async function replyStyles(text: Locator) {
  return text.evaluate((host) => {
    const resolve = (value: string): string => {
      const probe = document.createElement("span");
      probe.style.color = value;
      host.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    const ul = host.querySelector("ul");
    const ol = host.querySelector("ol");
    const link = host.querySelector("a");
    if (ul === null || ol === null || link === null) {
      throw new Error("The coach reply did not render a bulleted list, a numbered list and a link");
    }
    const linkStyle = getComputedStyle(link);
    return {
      ulMarker: getComputedStyle(ul).listStyleType,
      olMarker: getComputedStyle(ol).listStyleType,
      ulInset: getComputedStyle(ul).paddingInlineStart,
      markerColor: getComputedStyle(ul.querySelector("li")!, "::marker").color,
      linkColor: linkStyle.color,
      linkWeight: linkStyle.fontWeight,
      linkDecoration: linkStyle.textDecorationLine,
      linkOffset: linkStyle.textUnderlineOffset,
      brand: resolve("var(--brand)"),
      ink: resolve("var(--ink)"),
      ink2: resolve("var(--ink-2)"),
    };
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`a finished coach reply shows list markers and a visible link in ${colorScheme} mode`, async ({
    playwright,
  }, testInfo) => {
    const coach = createCoach(new Set());
    const app = await openHiddenChatApp({
      playwright,
      testInfo,
      script: coach.script,
      token: TOKEN,
    });
    try {
      const { page } = app;
      await page.emulateMedia({ colorScheme });
      await send(page);
      const text = reply(page);
      await expect(text.getByRole("link", { name: "example.com" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Stop responding" })).toHaveCount(0);

      const styles = await replyStyles(text);
      expect(styles.ulMarker, "Bulleted list items show no bullet").toBe("disc");
      expect(styles.olMarker, "Numbered list items show no number").toBe("decimal");
      expect(styles.ulInset, "Lists lose their inset").toBe("24px");
      expect(styles.markerColor, "List markers are not the secondary ink").toBe(styles.ink2);
      expect(styles.linkColor, "The link looks like body text, not a link").toBe(styles.brand);
      expect(styles.linkWeight, "The link looks like bold text").toBe("400");
      expect(styles.linkDecoration, "The link is not underlined").toBe("underline");
      expect(styles.linkOffset).toBe("2px");

      await text.getByRole("link", { name: "example.com" }).hover();
      await expect
        .poll(() => text.getByRole("link").evaluate((link) => getComputedStyle(link).color))
        .toBe(styles.ink);
      await page.mouse.move(0, 0);
      await page.screenshot({ path: testInfo.outputPath(`reply-${colorScheme}.png`) });
    } finally {
      coach.releaseAll();
      await app.close();
    }
  });
}

test("a streaming coach reply is formatted as it arrives and does not reflow when it finishes", async ({
  playwright,
}, testInfo) => {
  const coach = createCoach(new Set<Pause>(["after-dangling-marker", "before-final"]));
  const app = await openHiddenChatApp({ playwright, testInfo, script: coach.script, token: TOKEN });
  try {
    const { page } = app;
    await send(page);
    const text = reply(page);

    await expect.poll(() => coach.reached("after-dangling-marker")).toBe(true);
    await expect(
      text.getByRole("heading", { name: HEADING }),
      "The streaming reply shows raw '## ' markdown instead of a heading",
    ).toBeVisible();
    await expect(text.locator("li"), "The streaming reply shows raw '- ' items").toHaveCount(1);
    await expect(text).not.toContainText("##");
    await expect(
      text,
      "A half-typed list marker shows as a stray '-' before its item arrives",
    ).not.toHaveText(/-\s*$/u);
    await page.screenshot({ path: testInfo.outputPath("streaming-held-marker.png") });

    coach.resume("after-dangling-marker");
    await expect.poll(() => coach.reached("before-final")).toBe(true);
    await expect(text.getByRole("link", { name: "example.com" })).toBeVisible();
    await expect(text.locator("li")).toHaveCount(4);
    await page.screenshot({ path: testInfo.outputPath("streaming-complete-text.png") });
    const streamed = await text.evaluate((host) => ({
      html: host.innerHTML,
      height: host.getBoundingClientRect().height,
    }));

    coach.resume("before-final");
    await expect(page.getByRole("button", { name: "Stop responding" })).toHaveCount(0);
    const finished = await reply(page).evaluate((host) => ({
      html: host.innerHTML,
      height: host.getBoundingClientRect().height,
    }));
    expect(finished.html, "The reply re-renders into different markup when it finishes").toBe(
      streamed.html,
    );
    expect(finished.height, "The reply jumps in height when it finishes").toBe(streamed.height);
    await page.screenshot({ path: testInfo.outputPath("finished.png") });
  } finally {
    coach.releaseAll();
    await app.close();
  }
});

test("a long streaming coach reply keeps the newest line in view", async ({
  playwright,
}, testInfo) => {
  const coach = createCoach(new Set<Pause>(["before-final"]), LONG_REPLY_DELTAS, 40);
  const app = await openHiddenChatApp({ playwright, testInfo, script: coach.script, token: TOKEN });
  try {
    const { page } = app;
    await send(page);
    await expect.poll(() => coach.reached("before-final"), { timeout: 15_000 }).toBe(true);
    const text = reply(page);
    await expect(text.locator("li")).toHaveCount(35);
    const belowView = () =>
      page
        .locator(".conversation")
        .evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight);
    expect(
      await page
        .locator(".conversation")
        .evaluate((element) => element.scrollHeight > element.clientHeight),
    ).toBe(true);
    await expect
      .poll(belowView, { message: "The transcript stops following the streaming reply" })
      .toBeLessThanOrEqual(1);
    await expect(text.locator("li").last()).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath("long-streaming.png") });
  } finally {
    coach.releaseAll();
    await app.close();
  }
});
