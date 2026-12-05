import {
  daysAgo,
  expect,
  fillerTurn,
  test,
  type SeededTurn,
} from "./fixtures/coach-history-desktop.js";

const OLD_ATHLETE = "Which saddle height should I keep for the hill climbs?";
const OLD_COACH =
  "Keep the saddle height at 74 cm for the hill climbs and lower it only if your hips rock.";
const RECENT_ATHLETE = "Raised the saddle height again after the bike fit.";
const RECENT_COACH = "Good. Give the new saddle height a week before you judge it.";

function seededTurns(now: number): readonly SeededTurn[] {
  const turns: SeededTurn[] = [{ at: daysAgo(now, 91, 8), athlete: OLD_ATHLETE, coach: OLD_COACH }];
  for (let days = 89; days >= 3; days -= 1)
    turns.push(fillerTurn(daysAgo(now, days, 7), 90 - days));
  turns.push({ at: daysAgo(now, 2, 9), athlete: RECENT_ATHLETE, coach: RECENT_COACH });
  turns.push(fillerTurn(daysAgo(now, 1, 7), 88), fillerTurn(daysAgo(now, 1, 18), 89));
  return turns;
}

test.use({ seededHistory: { turns: seededTurns(Date.now()) } });

test("search finds a message three months back, marks it and reaches it with Enter", async ({
  coachHistory,
}) => {
  test.setTimeout(180_000);
  const { page, conversation, shot } = coachHistory;
  const searchButton = page.getByRole("button", { name: "Search conversation" });

  await expect(searchButton, "the Coach header has a Search button").toBeVisible();
  await expect(conversation.getByText(fillerTurn(new Date(), 89).athlete)).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    conversation.getByText(OLD_COACH),
    "the three-month-old message is not loaded before searching",
  ).toHaveCount(0);

  await page.keyboard.press(process.platform === "darwin" ? "Meta+f" : "Control+f");
  const bar = page.getByRole("search");
  const field = bar.getByRole("textbox", { name: "Search your conversation" });
  await expect(field).toBeFocused();
  await field.pressSequentially("saddle height", { delay: 20 });

  await expect(bar.getByRole("status")).toHaveText("2 of 2", { timeout: 15_000 });
  const recent = conversation.locator("[data-timeline-seq]", { hasText: RECENT_ATHLETE });
  await expect(recent.locator("mark[data-current]")).toHaveText(/saddle height/iu);
  await expect(recent.locator("mark[data-current]")).toBeInViewport();
  await shot("01-search-newest-match");

  await field.press("Enter");

  await expect(bar.getByRole("status")).toHaveText("1 of 2", { timeout: 15_000 });
  const old = conversation.locator("[data-timeline-seq]", { hasText: OLD_ATHLETE });
  await expect(old, "the window around the old match loads").toHaveCount(1, { timeout: 15_000 });
  const current = old.locator("mark[data-current]");
  await expect(current, "the old match is marked as the current match").toHaveText(
    /saddle height/iu,
  );
  await expect(current).toBeInViewport();
  await expect(conversation.locator("mark[data-current]")).toHaveCount(1);
  await expect(
    conversation.locator("[data-timeline-seq]", { hasText: OLD_COACH }).locator("mark"),
  ).toHaveCount(1);
  await page.waitForTimeout(300);
  await shot("02-search-three-months-back");

  await field.press("Escape");
  await expect(bar).toHaveCount(0);
  await expect(conversation.locator("mark[data-search-mark]")).toHaveCount(0);
});
