import type { AiFailedHold, StoppedReply } from "@enduragent/coach-contract";
import { msg, type Message } from "@enduragent/i18n";
import type { ChatNotice } from "../../coach-chat/notice";

const PRODUCT = { product: "Enduragent" } as const;

export const API_CREDIT_PAGES: Readonly<Record<string, string>> = {
  openai: "https://platform.openai.com/settings/organization/billing/overview",
  anthropic: "https://console.anthropic.com/settings/billing",
};

export const NOTICE_BUTTONS = {
  chatGpt: { text: msg("coachChat.notice.chatGptSignIn"), variant: "default" },
  openRouter: { text: msg("coachChat.notice.openRouterSignIn"), variant: "outline" },
  signInAgain: { text: msg("coachChat.notice.signInAgain"), variant: "default" },
  pickModel: { text: msg("coachChat.notice.key.pickModel"), variant: "default" },
  openPrivacy: { text: msg("coachChat.notice.openPrivacy"), variant: "default", leaves: true },
  addCredits: { text: msg("coachChat.notice.addCredits"), variant: "outline", leaves: true },
  openSettings: { text: msg("coachChat.notice.openSettings"), variant: "outline" },
  editKey: { text: msg("coachChat.notice.key.editKey"), variant: "ghost" },
  addApiCredit: {
    text: msg("coachChat.notice.key.addApiCredit"),
    variant: "ghost",
    leaves: true,
  },
  retry: { text: msg("coachChat.notice.retry"), variant: "outline" },
  discard: { text: msg("coachChat.notice.discard"), variant: "ghost" },
} as const satisfies Record<
  string,
  { text: Message; variant: "default" | "outline" | "ghost"; leaves?: true }
>;

export type NoticeButton = keyof typeof NOTICE_BUTTONS;

export interface NoticeView {
  readonly text: Message;
  readonly danger: boolean;
  readonly info?: { readonly title: Message; readonly body: Message };
  readonly buttons: readonly NoticeButton[];
}

export interface NoticeNames {
  readonly provider: (provider: string) => string;
  readonly activeProvider: string | null;
  readonly amount: (usd: number) => string;
}

const OPENROUTER = { provider: "OpenRouter" } as const;

function keyView({ errorKind, provider }: AiFailedHold, names: NoticeNames): NoticeView {
  const name = { provider: names.provider(provider) };
  if (errorKind === "model") {
    return { text: msg("coachChat.notice.key.model"), danger: true, buttons: ["pickModel"] };
  }
  const billing = errorKind === "billing";
  if (billing && provider === "openrouter") {
    const text = msg("coachChat.notice.key.billingOpenRouter", name);
    return { text, danger: true, buttons: ["addCredits"] };
  }
  const text = billing
    ? msg("coachChat.notice.key.billing", name)
    : msg("coachChat.notice.key.auth", name);
  const fix = billing && provider in API_CREDIT_PAGES ? "addApiCredit" : "editKey";
  if (provider === "openai") {
    const title = msg("coachChat.notice.key.chatGptPlansTitle");
    const body = billing
      ? msg("coachChat.notice.key.chatGptBillingInfo")
      : msg("coachChat.notice.key.chatGptAuthInfo");
    const buttons = ["chatGpt", "openRouter", fix] as const;
    return { text, danger: true, info: { title, body }, buttons };
  }
  const buttons = ["openRouter", fix] as const;
  if (provider !== "anthropic" || billing) return { text, danger: true, buttons };
  const title = msg("coachChat.notice.key.claudePlansTitle");
  const info = { title, body: msg("coachChat.notice.key.claudeAuthInfo") };
  return { text, danger: true, info, buttons };
}

function stoppedView(
  reason: StoppedReply["reason"],
  keptAtStop: boolean,
  names: NoticeNames,
): NoticeView {
  const buttons = ["retry", "discard"] as const;
  switch (reason) {
    case "stopped":
      return { text: msg("coachChat.notice.stopped"), danger: false, buttons };
    case "app-closed":
    case "detached":
      return {
        text: keptAtStop
          ? msg("coachChat.notice.keptAtStop")
          : msg("coachChat.notice.interruptedNothingSaved"),
        danger: false,
        buttons,
      };
    case "not-saved":
      return { text: msg("coachChat.notice.notSaved", PRODUCT), danger: true, buttons };
    case "rate_limit":
      return { text: msg("coachChat.notice.rateLimited"), danger: true, buttons };
    case "provider-down":
      return { text: msg("coachChat.notice.providerDown"), danger: true, buttons };
    case "subscription-signed-out": {
      const { activeProvider, provider } = names;
      const text =
        activeProvider === null
          ? msg("coachChat.notice.failed")
          : msg("coachChat.notice.signInEnded", { provider: provider(activeProvider) });
      return { text, danger: true, buttons: ["signInAgain", ...buttons] };
    }
    case "openrouter-free-data-policy":
      return {
        text: msg("coachChat.notice.freeBlocked", OPENROUTER),
        danger: true,
        info: {
          title: msg("coachChat.notice.freeBlockedInfoLabel"),
          body: msg("coachChat.notice.freeBlockedInfo", OPENROUTER),
        },
        buttons: ["openPrivacy", "addCredits", ...buttons],
      };
    default:
      return { text: msg("coachChat.notice.failed"), danger: true, buttons };
  }
}

export function noticeView(notice: ChatNotice, names: NoticeNames): NoticeView {
  switch (notice.kind) {
    case "key":
      return keyView(notice.problem, names);
    case "spend-cap": {
      const amount = { amount: names.amount(notice.capUsd) };
      const buttons = ["openSettings"] as const;
      if (!notice.waits) {
        return { text: msg("coachChat.notice.capWarns", amount), danger: false, buttons };
      }
      const info = {
        title: msg("coachChat.notice.capInfoLabel"),
        body: msg("coachChat.notice.capInfo"),
      };
      return { text: msg("coachChat.notice.capWaits", amount), danger: true, info, buttons };
    }
    case "stopped":
      return stoppedView(notice.stopped.reason, notice.keptAtStop, names);
    case "free-model":
      return {
        text: msg("coachChat.notice.freeModel", OPENROUTER),
        danger: false,
        info: {
          title: msg("coachChat.notice.freeModelInfoLabel", OPENROUTER),
          body: msg("coachChat.notice.freeModelInfo", OPENROUTER),
        },
        buttons: ["addCredits"],
      };
    case "connecting":
      return { text: msg("coachChat.notice.connecting"), danger: false, buttons: [] };
  }
}
