import { msg, type Message } from "@enduragent/i18n";
import { FREE_COACH_COPY } from "../free-coach/copy";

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
  msg("settings.privacy.sent.buttons"),
  msg("settings.privacy.sent.steps"),
  msg("settings.privacy.sent.outcomes"),
  msg("settings.privacy.sent.planSteps"),
  msg("settings.privacy.sent.planWeek"),
  msg("settings.privacy.sent.lifeHappened"),
  msg("settings.privacy.sent.telegram"),
  msg("settings.privacy.sent.messages"),
  msg("settings.privacy.sent.replies"),
  msg("settings.privacy.sent.freeModel"),
  msg("settings.privacy.sent.errors"),
  msg("settings.privacy.sent.feedback"),
  msg("settings.privacy.sent.state"),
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

const PRIVACY_NEVER_WITH_FREE_COACH: readonly Message[] = [
  ...PRIVACY_NEVER.slice(0, -1),
  msg("freeCoach.privacyNeverName"),
];

export function privacyNeverItems(freeCoachOffered: boolean): readonly Message[] {
  return freeCoachOffered ? PRIVACY_NEVER_WITH_FREE_COACH : PRIVACY_NEVER;
}

function withFreeCoachSent(items: readonly Message[]): readonly Message[] {
  const at = items.findIndex((item) => item.key === "settings.privacy.sent.freeModel") + 1;
  return [...items.slice(0, at), FREE_COACH_COPY.privacySent, ...items.slice(at)];
}

const PRIVACY_SENT_WITH_FREE_COACH = withFreeCoachSent(PRIVACY_SENT);
const PRIVACY_SENT_NO_CHECK_IN_WITH_FREE_COACH = withFreeCoachSent(PRIVACY_SENT_NO_CHECK_IN);

export function privacySentItems(freeCoachOffered: boolean, checkIn: boolean): readonly Message[] {
  if (checkIn) return freeCoachOffered ? PRIVACY_SENT_WITH_FREE_COACH : PRIVACY_SENT;
  return freeCoachOffered ? PRIVACY_SENT_NO_CHECK_IN_WITH_FREE_COACH : PRIVACY_SENT_NO_CHECK_IN;
}
