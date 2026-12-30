import type { AiFailedHold, FreeCoachFailure, StoppedReply } from "@enduragent/coach-contract";
import { msg, type Message } from "@enduragent/i18n";
import { noticeTellsOfPart, type ChatNotice } from "../../coach-chat/notice";
import { freeCoachUsedUp } from "../../free-coach/terms";
import { FREE_COACH_COPY, freeCoachCountCopy, freeCoachNotSavedReason } from "../free-coach/copy";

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
  buyCredits: { text: FREE_COACH_COPY.buyCredits, variant: "outline" },
  chooseAnotherAi: { text: FREE_COACH_COPY.chooseAnotherAi, variant: "ghost" },
  fixKey: { text: msg("coachChat.notice.key.editKey"), variant: "outline" },
  changeAi: { text: FREE_COACH_COPY.chooseAnotherAi, variant: "outline" },
  changeAiLast: { text: FREE_COACH_COPY.chooseAnotherAi, variant: "ghost" },
  checkAgain: { text: msg("setup.ai.claude.recheck"), variant: "ghost" },
  freeCoachSignInAgain: { text: FREE_COACH_COPY.signInAgain, variant: "outline" },
  freeCoachTryAgain: { text: msg("setup.openrouter.tryAgain"), variant: "outline" },
} as const satisfies Record<
  string,
  { text: Message; variant: "default" | "outline" | "ghost"; leaves?: true }
>;

export type NoticeButton = keyof typeof NOTICE_BUTTONS;

export interface NoticeView {
  readonly text: Message;
  readonly danger: boolean;
  readonly info?: { readonly title: Message; readonly body: Message; readonly bodyOnly?: true };
  readonly buttons: readonly NoticeButton[];
}

export interface NoticeNames {
  readonly provider: (provider: string) => string;
  readonly activeProvider: string | null;
  readonly amount: (usd: number) => string;
}

const OPENROUTER = { provider: "OpenRouter" } as const;

const FAILED = msg("coachChat.notice.failed");

const FREE_COACH_UNAVAILABLE: NoticeView = {
  text: FREE_COACH_COPY.unavailable,
  danger: true,
  buttons: ["retry", "discard", "chooseAnotherAi"],
};

export function freeCoachSignInButton(failure: FreeCoachFailure | null): NoticeButton {
  const later =
    failure?.kind === "sign-in" &&
    (failure.reason === "rate-limited" || failure.reason === "unavailable");
  return later ? "freeCoachTryAgain" : "freeCoachSignInAgain";
}

export function freeCoachSignInResult(failure: FreeCoachFailure | null): readonly Message[] {
  if (failure?.kind !== "sign-in") return [];
  switch (failure.reason) {
    case "not-finished":
      return [msg("setup.openrouter.failed.notFinished")];
    case "not-switched":
      return [FREE_COACH_COPY.notSwitched];
    case "failed":
      return [FREE_COACH_COPY.signInFailed];
    case "rate-limited":
      return [FREE_COACH_COPY.notFinishedShort, FREE_COACH_COPY.tooManySignIns];
    case "unavailable":
      return [FREE_COACH_COPY.notFinishedShort, FREE_COACH_COPY.cantBeReached];
    case "not-saved": {
      const reason = freeCoachNotSavedReason(failure.refusal);
      return reason === null ? [FREE_COACH_COPY.notSaved] : [FREE_COACH_COPY.notSaved, reason];
    }
  }
}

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

const REPLY_CUT: NoticeView = {
  text: msg("coach.error.replyCut"),
  danger: true,
  info: { title: msg("coach.error.replyCutInfoLabel"), body: msg("coach.error.replyCutInfo") },
  buttons: ["retry", "discard"],
};

function noteView(cause: NoticeView, isCut: boolean): NoticeView {
  const text = isCut ? msg("coach.error.noteSavedReplyCut") : msg("coach.error.noteSaved");
  const isKnown = cause.text.key !== FAILED.key && cause !== REPLY_CUT;
  if (!isKnown) return { text, danger: true, buttons: REPLY_CUT.buttons };
  const info = { title: msg("coach.error.noteSavedInfoLabel"), body: cause.text };
  return { text, danger: true, info, buttons: cause.buttons };
}

function stoppedView(stopped: StoppedReply, names: NoticeNames): NoticeView {
  const { reason, savedNote } = stopped;
  const isCut = noticeTellsOfPart(stopped);
  const cause = causeView(reason, names);
  if (reason === "stopped" || reason === "not-saved") return cause;
  if (savedNote === true) return noteView(cause, isCut);
  if (!isCut) return cause;
  const mayBeStopped = reason === "app-closed" || reason === "detached";
  return { ...REPLY_CUT, danger: !mayBeStopped };
}

function causeView(reason: StoppedReply["reason"], names: NoticeNames): NoticeView {
  const buttons = ["retry", "discard"] as const;
  const { activeProvider } = names;
  const name = { provider: activeProvider === null ? "" : names.provider(activeProvider) };
  const named = (text: Message): Message => (activeProvider === null ? FAILED : text);
  switch (reason) {
    case "stopped":
      return { text: msg("coachChat.notice.stopped"), danger: false, buttons };
    case "reply-cut":
      return REPLY_CUT;
    case "not-saved":
      return { text: msg("coachChat.notice.notSaved", PRODUCT), danger: true, buttons };
    case "rate_limit":
      return { text: msg("coachChat.notice.rateLimited"), danger: true, buttons };
    case "provider-down":
      return { text: msg("coachChat.notice.providerDown"), danger: true, buttons };
    case "subscription-signed-out":
      return {
        text: named(msg("coachChat.notice.signInEnded", name)),
        danger: true,
        buttons: ["signInAgain", ...buttons],
      };
    case "provider-refused":
      return {
        text: named(msg("coachChat.notice.refused", name)),
        danger: true,
        buttons: ["changeAi", ...buttons],
      };
    case "provider-auth":
      return {
        text: named(msg("coachChat.notice.key.auth", name)),
        danger: true,
        buttons: ["fixKey", ...buttons],
      };
    case "provider-credits":
      return {
        text: named(msg("coachChat.notice.key.billing", name)),
        danger: true,
        buttons: ["changeAi", ...buttons],
      };
    case "openrouter-credits":
      return {
        text: msg("coachChat.notice.key.billingOpenRouter", OPENROUTER),
        danger: true,
        buttons: ["addCredits", ...buttons],
      };
    case "model-unavailable":
      return {
        text: msg("coachChat.notice.key.model"),
        danger: true,
        buttons: ["pickModel", ...buttons],
      };
    case "free-coach-unavailable":
      return FREE_COACH_UNAVAILABLE;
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
      return { text: FAILED, danger: true, buttons: [...buttons, "changeAiLast"] };
  }
}

export function noticeView(notice: ChatNotice, names: NoticeNames): NoticeView {
  switch (notice.kind) {
    case "free-coach-out":
      return {
        text: freeCoachUsedUp(notice.credits) ? FREE_COACH_COPY.out : FREE_COACH_COPY.notEnough,
        danger: true,
        buttons: ["buyCredits", "chooseAnotherAi"],
      };
    case "free-coach-other-device":
      return {
        text: FREE_COACH_COPY.otherDevice,
        danger: true,
        info: {
          title: FREE_COACH_COPY.otherDeviceInfoLabel,
          body: FREE_COACH_COPY.otherDeviceInfo,
          bodyOnly: true,
        },
        buttons: ["freeCoachSignInAgain"],
      };
    case "free-coach-held":
      return FREE_COACH_UNAVAILABLE;
    case "free-coach-low":
      return {
        text: freeCoachCountCopy("low", notice.credits),
        danger: false,
        info: {
          title: FREE_COACH_COPY.lowInfoLabel,
          body: FREE_COACH_COPY.lowInfo,
          bodyOnly: true,
        },
        buttons: ["buyCredits"],
      };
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
      return stoppedView(notice.stopped, names);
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
    case "ai-check": {
      const provider = names.provider(notice.provider);
      const buttons = ["changeAi", "checkAgain"] as const;
      switch (notice.status) {
        case "unreachable": {
          const text = msg("coachChat.notice.check.unreachable", { ...PRODUCT, provider });
          return { text, danger: false, buttons };
        }
        case "not-answering": {
          const text = msg("coachChat.notice.check.notAnswering", { provider });
          return { text, danger: false, buttons };
        }
        case "checking":
          return { text: msg("setup.ai.check.checking", { provider }), danger: false, buttons };
        case "refused": {
          const text = msg("coachChat.notice.check.refused", { provider });
          return { text, danger: false, buttons: ["changeAi"] };
        }
      }
    }
    case "connecting":
      return { text: msg("coachChat.notice.connecting"), danger: false, buttons: [] };
  }
}
