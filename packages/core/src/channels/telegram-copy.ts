import { msg, type Message } from "@enduragent/i18n";
import type { Phrasebook } from "@enduragent/i18n/messages";
import { telegramWelcomeUsage } from "../usage-events/notices.js";

export function telegramWelcomeMessage(updateDescription: string): Message {
  return msg("telegram.welcome", {
    product: "Cycling Coach",
    service: "intervals.icu",
    plan: "/plan",
    workout: "/workout",
    status: "/status",
    review: "/review",
    feedback: "/feedback",
    sync: "/sync",
    version: "/version",
    whatsnew: "/whatsnew",
    update: "/update",
    updateDescription,
  });
}

export function telegramWelcomeText(
  book: Phrasebook,
  updateDescription: string,
  sharingUsage: boolean,
): string {
  const welcome = book.say(telegramWelcomeMessage(updateDescription));
  return sharingUsage ? `${welcome}\n\n${book.say(telegramWelcomeUsage())}` : welcome;
}

export function telegramReleaseMessage(value: string | Message): string | Message {
  if (typeof value !== "string") return value;
  switch (value) {
    case "Check for updates in the Desktop app":
      return msg("telegram.release.desktopUpdateDescription");
    case "Open the Desktop app to see release notes.":
      return msg("telegram.release.desktopReleaseNotes");
    case "Updates are installed from the Desktop app.":
      return msg("telegram.release.desktopUpdateNotice");
    default:
      return value;
  }
}
