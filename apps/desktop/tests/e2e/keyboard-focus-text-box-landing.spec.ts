import { expect, test } from "@playwright/test";
import type { PlanChangeModel } from "@enduragent/coach-contract";
import { watchFocusNeverLost } from "../helpers/focus-never-lost.js";
import { openFakeCoachChat } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import {
  applying,
  card,
  CHANGE,
  CHANGE_ID,
  ONE_RIDE,
  plan,
  withCard,
} from "../helpers/plan-change-feed.js";

const NEXT: PlanChangeModel = {
  ...CHANGE,
  changeId: "01J00000000000000000000NXT",
  title: "Limit Thursday duration",
  intent: { kind: "weekday-duration", day: 4, minutes: 30 },
};

const cards = [
  { kind: "Plan Change card", change: CHANGE, title: CHANGE.title, button: "Apply to Plan" },
  {
    kind: "one-workout card",
    change: ONE_RIDE,
    title: "Friday: Easy ride becomes 30 min",
    button: "Approve",
  },
] as const;

const afters = [
  { name: "types and sends with Enter", keys: ["T", "h", "a", "n", "k", "s", "Enter"] },
  { name: "types a letter and deletes it", keys: ["x", "Backspace"] },
] as const;

for (const shown of cards) {
  for (const after of afters) {
    test(`keyboard focus: ${shown.button} on a ${shown.kind}, then the athlete ${after.name}: the next card leaves focus in the text box`, async ({
      playwright,
    }, testInfo) => {
      const feed = createNewChatFeed(withCard(shown.change));
      const app = await openFakeCoachChat({
        playwright,
        testInfo,
        feed,
        onRequest: applying(feed, []),
      });
      try {
        const page = app.page;
        const { box, log } = newChatPage(page);
        const button = card(page, shown.title).getByRole("button", {
          name: shown.button,
          exact: true,
        });
        await expect(button).toBeVisible();
        await button.focus();
        await page.keyboard.press("Enter");
        await expect(card(page, shown.title)).toHaveCount(0);
        await expect(box, "the app gives focus to the text box").toBeFocused();
        for (const key of after.keys) await page.keyboard.press(key);
        await expect(box).toHaveValue("");
        const stop = await watchFocusNeverLost(page);
        feed.show({
          plan: plan({ pending: [NEXT] }),
          planPlaces: [
            { changeId: CHANGE_ID, afterSeq: 1 },
            { changeId: NEXT.changeId, afterSeq: 2 },
          ],
          waitingCards: [{ seq: null, card: "plan-change" }],
        });
        await expect(card(page, NEXT.title)).toBeVisible();
        await expect(log, "the conversation announces the card").toHaveAttribute(
          "aria-live",
          "polite",
        );
        await expect(log).toContainText(NEXT.title);
        await page.waitForTimeout(300);
        await expect(box, "the new card does not take focus from the text box").toBeFocused();
        expect(await stop(), "focus never drops to <body>").toEqual([]);
      } finally {
        await app.close();
      }
    });
  }
}
