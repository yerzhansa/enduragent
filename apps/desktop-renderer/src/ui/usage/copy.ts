import { msg, type Message } from "@enduragent/i18n";

const PRODUCT = "Enduragent";

export const USAGE_PRIVACY_HREF = "https://enduragent.icu/privacy.html";

export const USAGE_LINK_CLASS =
  "cursor-pointer border-0 bg-transparent p-0 text-brand underline underline-offset-2 hover:text-ink disabled:cursor-default disabled:opacity-64";

export const SETUP_USAGE_COPY = {
  notice: msg("setup.usage.notice", { product: PRODUCT }),
  details: msg("setup.usage.details"),
  turnOff: msg("setup.usage.turnOff"),
  later: msg("setup.usage.later"),
  off: msg("setup.usage.off"),
  turnOn: msg("setup.usage.turnOn"),
} as const;

export function setupUsageManaged(variable: string): Message {
  return msg("setup.usage.managed", { variable });
}

export function setupUsageOffNoCheckIn(variable: string): Message {
  return msg("setup.usage.offNoCheckIn", { variable });
}

export const CHAT_USAGE_COPY = {
  title: msg("chat.usage.title", { product: PRODUCT }),
  body: msg("chat.usage.body"),
  later: msg("chat.usage.later"),
  details: msg("chat.usage.details"),
  turnOff: msg("chat.usage.turnOff"),
  ok: msg("chat.usage.ok"),
  off: msg("chat.usage.off"),
  undo: msg("chat.usage.undo"),
} as const;

export function chatUsageOffNoCheckIn(variable: string): Message {
  return msg("chat.usage.offNoCheckIn", { variable });
}

export const PRIVACY_COPY = {
  title: msg("settings.privacy.title"),
  usageTitle: msg("settings.privacy.usage.title"),
  usageOn: msg("settings.privacy.usage.on"),
  usageOff: msg("settings.privacy.usage.off"),
  sentTitle: msg("settings.privacy.sent.title"),
  neverTitle: msg("settings.privacy.never.title"),
  ip: msg("settings.privacy.sent.ip"),
  where: msg("settings.privacy.where"),
  bot: msg("settings.privacy.bot"),
  more: msg("settings.privacy.more"),
} as const;

export function privacyUsageManaged(variable: string): Message {
  return msg("settings.privacy.usage.managed", { variable, product: PRODUCT });
}

export function privacyUsageManagedNoCheckIn(variable: string, checkInVariable: string): Message {
  return msg("settings.privacy.usage.managedNoCheckIn", {
    variable,
    checkInVariable,
    product: PRODUCT,
  });
}

export function privacyUsageOffNoCheckIn(variable: string): Message {
  return msg("settings.privacy.usage.offNoCheckIn", { variable });
}

export const PRIVACY_SENT: readonly Message[] = [
  msg("settings.privacy.sent.pages"),
  msg("settings.privacy.sent.steps"),
  msg("settings.privacy.sent.planSteps"),
  msg("settings.privacy.sent.planWeek"),
  msg("settings.privacy.sent.lifeHappened"),
  msg("settings.privacy.sent.telegram"),
  msg("settings.privacy.sent.messages"),
  msg("settings.privacy.sent.replies"),
  msg("settings.privacy.sent.freeModel"),
  msg("settings.privacy.sent.fields"),
  msg("settings.privacy.sent.checkIn"),
];

export const PRIVACY_SENT_NO_CHECK_IN: readonly Message[] = PRIVACY_SENT.filter(
  (item) => item.key !== "settings.privacy.sent.checkIn",
);

export const PRIVACY_NEVER: readonly Message[] = [
  msg("settings.privacy.never.messages"),
  msg("settings.privacy.never.plan"),
  msg("settings.privacy.never.training"),
  msg("settings.privacy.never.keys"),
  msg("settings.privacy.never.name", { product: PRODUCT }),
];
