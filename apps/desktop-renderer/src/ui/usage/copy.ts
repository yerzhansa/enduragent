import { msg, type Message } from "@enduragent/i18n";

const PRODUCT = "Enduragent";

export const USAGE_PRIVACY_HREF = "https://enduragent.icu/privacy.html";

export const USAGE_LINK_CLASS =
  "cursor-pointer border-0 bg-transparent p-0 text-brand underline underline-offset-2 hover:text-ink";

export const SETUP_USAGE_LINK_CLASS =
  "cursor-pointer border-0 bg-transparent p-0 font-normal text-ink-2 underline underline-offset-2 whitespace-nowrap hover:text-ink";

export const SETUP_USAGE_COPY = {
  line: msg("setup.usage.line", { product: PRODUCT }),
  details: msg("setup.usage.details"),
  turnOffInSettings: msg("setup.usage.turnOffInSettings"),
} as const;

export const PRIVACY_COPY = {
  title: msg("settings.privacy.title"),
  usageTitle: msg("settings.privacy.usage.title"),
  usageOn: msg("settings.privacy.usage.on"),
  usageOff: msg("settings.privacy.usage.off"),
  neverContent: msg("settings.privacy.never.content"),
  neverIdentity: msg("settings.privacy.never.identity"),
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
