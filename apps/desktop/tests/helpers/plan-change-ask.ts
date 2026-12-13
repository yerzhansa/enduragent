import type { Page } from "@playwright/test";
import type { PlanChangeIntent } from "@enduragent/coach-contract";
import { askCoachToChange } from "./calendar-app.js";
import { newChatPage } from "./new-chat-page.js";
import type { PlanChangeChat } from "./plan-change-chat.js";

export async function askForChangeInChat(
  scenario: { readonly page: Page; readonly chat: PlanChangeChat },
  text: string,
  intent: PlanChangeIntent,
): Promise<void> {
  scenario.chat.reads(text, { intent });
  await askCoachToChange(scenario.page);
  const { box, send } = newChatPage(scenario.page);
  await box.fill(text);
  await send.click();
}
