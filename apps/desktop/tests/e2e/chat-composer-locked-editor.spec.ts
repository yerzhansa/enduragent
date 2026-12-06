import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  acceptHistoryWeek,
  draftCard,
  launchFlow,
  pickFocus,
  skipLimits,
  startCreation,
  stepCard,
  type FlowScenario,
} from "../helpers/plan-creation-flow.js";

test.describe.configure({ timeout: 120_000 });

function composer(page: Page) {
  return page.locator("#message");
}

async function talkToCoach(
  scenario: FlowScenario,
  step: Locator,
  placeholder: string,
  question: string,
) {
  const { page, backend } = scenario;
  const reply = `Answer to: ${question}`;
  backend.replyNext({ text: reply });
  await expect(composer(page), "the composer stays open during Plan creation").toBeEnabled();
  await expect(composer(page)).toHaveAttribute("placeholder", placeholder);
  await composer(page).fill(question);
  await expect(page.getByRole("button", { name: "Send message", exact: true })).toBeEnabled();
  await composer(page).press("Enter");
  await expect(page.getByText(reply, { exact: true })).toBeVisible();
  await expect(composer(page)).toHaveValue("");
  await expect(step, "sending a message keeps the Plan creation step open").toBeVisible();
}

test("keeps the composer usable at every step of Plan creation", async ({
  playwright,
}, testInfo) => {
  const scenario = await launchFlow(playwright, testInfo);
  try {
    const { page, backend } = scenario;
    await startCreation(page);
    await backend.seedUsualWeekHistory();
    const sent = backend.chatSubmissions;
    await talkToCoach(
      scenario,
      stepCard(page, "goal"),
      "Message your coach",
      "Which goal suits a spring sportive?",
    );
    await pickFocus(page, "Endurance");
    await talkToCoach(
      scenario,
      stepCard(page, "week"),
      "Message your coach",
      "Is seven hours a week enough?",
    );
    await acceptHistoryWeek(page);
    await talkToCoach(
      scenario,
      stepCard(page, "limits"),
      "Message your coach",
      "Should I mention my sore knee?",
    );
    await skipLimits(page);
    await talkToCoach(
      scenario,
      draftCard(page),
      "Ask your coach to change this Draft",
      "Why is week 3 easier?",
    );
    expect(
      backend.chatSubmissions - sent,
      "every message reached the coach",
    ).toBeGreaterThanOrEqual(4);
    expect((await backend.card())?.step).toBe("draft");
  } finally {
    await scenario.finish();
  }
});

test("keeps an unsent message in the composer while the athlete answers a step", async ({
  playwright,
}, testInfo) => {
  const scenario = await launchFlow(playwright, testInfo);
  try {
    const { page } = scenario;
    await startCreation(page);
    await composer(page).fill("Is Sunday still a long ride?");
    await pickFocus(page, "General fitness");
    await expect(stepCard(page, "week")).toBeVisible();
    await expect(composer(page), "answering a step leaves the message in the composer").toHaveValue(
      "Is Sunday still a long ride?",
    );
    await expect(composer(page)).toBeEnabled();
    await expect(page.getByRole("button", { name: "Send message", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Attach files" })).toBeEnabled();
  } finally {
    await scenario.finish();
  }
});
