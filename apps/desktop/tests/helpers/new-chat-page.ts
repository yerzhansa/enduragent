import type { Locator, Page } from "@playwright/test";

export interface NewChatPage {
  readonly log: Locator;
  readonly athleteMessages: Locator;
  readonly coachMessages: Locator;
  readonly waiting: Locator;
  readonly waitingItems: Locator;
  readonly notice: Locator;
  readonly box: Locator;
  readonly send: Locator;
  readonly stop: Locator;
  readonly retry: Locator;
  readonly discard: Locator;
  readonly jumpToLatest: Locator;
  say(text: string): Promise<void>;
}

export function newChatPage(page: Page): NewChatPage {
  const log = page.getByRole("log", { name: "Coach conversation" });
  const spokenBy = (label: string): Locator =>
    log.getByRole("article").filter({ has: page.getByText(label, { exact: true }) });
  const waiting = page.getByRole("region", { name: /^Queued messages/u });
  const notice = page.locator("[data-chat-notice]");
  const box = page.getByRole("textbox", { name: "Message your coach" });
  return {
    log,
    athleteMessages: spokenBy("Your message"),
    coachMessages: spokenBy("Coach response"),
    waiting,
    waitingItems: waiting.getByRole("listitem"),
    notice,
    box,
    send: page.getByRole("button", { name: "Send message" }),
    stop: page.getByRole("button", { name: "Stop responding" }),
    retry: notice.getByRole("button", { name: "Retry" }),
    discard: notice.getByRole("button", { name: "Discard" }),
    jumpToLatest: page.getByRole("button", { name: "Jump to latest" }),
    async say(text) {
      await box.fill(text);
      await box.press("Enter");
    },
  };
}

/** Starts counting the elements that the conversation log adds with `text` in them (WCAG 4.1.3). */
export async function watchAdded(page: Page, text: string): Promise<() => Promise<number>> {
  await page.evaluate((watched) => {
    const log = document.querySelector('[role="log"]');
    if (log === null) throw new Error("the conversation log is missing");
    const counts = ((globalThis as { addedToLog?: Record<string, number> }).addedToLog ??= {});
    counts[watched] = 0;
    new MutationObserver((records) => {
      for (const { addedNodes } of records)
        for (const node of addedNodes)
          if (node instanceof Element && node.textContent?.includes(watched)) counts[watched] += 1;
    }).observe(log, { childList: true, subtree: true });
  }, text);
  return () =>
    page.evaluate(
      (watched) =>
        (globalThis as { addedToLog?: Record<string, number> }).addedToLog?.[watched] ?? 0,
      text,
    );
}
