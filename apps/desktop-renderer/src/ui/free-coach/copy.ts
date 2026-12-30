import type { FreeCoachKeySaveRefusal } from "@enduragent/coach-contract";
import { msg, type Message } from "@enduragent/i18n";
import { FREE_COACH_NAME } from "../../free-coach/terms";
import {
  PLATFORM_COPY,
  platformCredentialEncryptionUnavailable,
  rendererPlatformProjection,
  type DesktopPlatformProjection,
} from "../../platform-copy";
import { unusableKeyFolderMessage } from "../key-folder-message";

const PRODUCT = { product: "Enduragent" } as const;
const COMPUTER = { computer: PLATFORM_COPY.computer } as const;

export const FREE_COACH_STARTER_CREDITS_FALLBACK = 50;

export const FREE_COACH_COPY = {
  name: msg("freeCoach.name"),
  continueWithGoogle: msg("freeCoach.continueWithGoogle"),
  pausedSubtitle: msg("freeCoach.pausedSubtitle"),
  ownAi: msg("freeCoach.ownAi"),
  freeCoachInfoLabel: msg("freeCoach.freeCoachInfoLabel"),
  freeCoachInfo: msg("freeCoach.freeCoachInfo", PRODUCT),
  freeCoachRowInfoLabel: msg("freeCoach.freeCoachRowInfoLabel"),
  freeCoachRowInfo: msg("freeCoach.freeCoachRowInfo"),
  otherDeviceInfoLabel: msg("freeCoach.otherDeviceInfoLabel", COMPUTER),
  otherDeviceInfo: msg("freeCoach.otherDeviceInfo"),
  pausedInfoLabel: msg("freeCoach.pausedInfoLabel"),
  pausedInfo: msg("freeCoach.pausedInfo"),
  lowInfoLabel: msg("freeCoach.lowInfoLabel"),
  lowInfo: msg("freeCoach.lowInfo"),
  buyCredits: msg("freeCoach.buyCredits"),
  buyCreditsMessage: msg("freeCoach.buyCreditsMessage"),
  chooseAnotherAi: msg("freeCoach.chooseAnotherAi"),
  dismiss: msg("freeCoach.dismiss"),
  switchAi: msg("freeCoach.switchAi"),
  signOut: msg("freeCoach.signOut"),
  signInAgain: msg("freeCoach.signInAgain"),
  deleteAccount: msg("freeCoach.deleteAccount", PRODUCT),
  signingInGoogle: msg("freeCoach.signingInGoogle"),
  googleWaitHint: msg("freeCoach.googleWaitHint"),
  signInFailed: msg("freeCoach.signInFailed"),
  notFinishedShort: msg("freeCoach.notFinishedShort"),
  notSaved: msg("freeCoach.notSaved", COMPUTER),
  notSwitched: msg("freeCoach.notSwitched"),
  noCreditsForReply: msg("freeCoach.noCreditsForReply"),
  tooManySignIns: msg("freeCoach.tooManySignIns"),
  cantBeReached: msg("freeCoach.cantBeReached"),
  pausedResult: msg("freeCoach.pausedResult"),
  otherDeviceRow: msg("freeCoach.otherDeviceRow"),
  coachRoute: msg("freeCoach.coachRoute"),
  out: msg("freeCoach.out"),
  notEnough: msg("freeCoach.notEnough"),
  otherDevice: msg("freeCoach.otherDevice"),
  unavailable: msg("freeCoach.unavailable"),
  receiptOtherDevice: msg("freeCoach.receiptOtherDevice", { provider: FREE_COACH_NAME }),
  receiptNotEnough: msg("freeCoach.receiptNotEnough", { provider: FREE_COACH_NAME }),
  accountTitle: msg("freeCoach.accountTitle", PRODUCT),
  deleteTitle: msg("freeCoach.deleteTitle", PRODUCT),
  deleteCopy: msg("freeCoach.deleteCopy", COMPUTER),
  deleteConfirm: msg("freeCoach.deleteConfirm"),
  deleteBusy: msg("freeCoach.deleteBusy"),
  deleteFailed: msg("freeCoach.deleteFailed", COMPUTER),
  deleteGoogleButton: msg("freeCoach.deleteGoogleButton"),
  deleteGoogleWait: msg("freeCoach.deleteGoogleWait"),
  privacyAccount: msg("freeCoach.privacyAccount", COMPUTER),
  privacyDeleted: msg("freeCoach.privacyDeleted", PRODUCT),
  aiSubtitle: msg("freeCoach.aiSubtitle"),
  aiTooltipLead: msg("freeCoach.aiTooltipLead"),
  aiTooltipBody: msg("freeCoach.aiTooltipBody", {
    chatgpt: "ChatGPT",
    claudeCode: "Claude Code",
    openrouter: "OpenRouter",
  }),
} as const satisfies Readonly<Record<string, Message>>;

const COUNT_COPY = {
  laneHint: (count: number) => msg("freeCoach.laneHint", { count }),
  creditsLeft: (count: number) => msg("freeCoach.creditsLeft", { count }),
  creditsNotUpdated: (count: number) => msg("freeCoach.creditsNotUpdated", { count }),
  creditsNotEnough: (count: number) => msg("freeCoach.creditsNotEnough", { count }),
  low: (count: number) => msg("freeCoach.low", { count }),
} as const;

export type FreeCoachCountCopy = keyof typeof COUNT_COPY;

export function freeCoachCountCopy(kind: FreeCoachCountCopy, count: number): Message {
  return COUNT_COPY[kind](count);
}

export function freeCoachNoCreditsKept(provider: string): Message {
  return msg("freeCoach.noCreditsKept", { provider });
}

export function freeCoachNotSavedReason(
  refusal: FreeCoachKeySaveRefusal,
  projection: DesktopPlatformProjection = rendererPlatformProjection(),
): Message | null {
  if (refusal === "key-folder-unusable" || refusal === "telegram-folder-unusable") {
    return unusableKeyFolderMessage(refusal, projection);
  }
  return refusal === "encryption-unavailable"
    ? platformCredentialEncryptionUnavailable(projection)
    : null;
}
