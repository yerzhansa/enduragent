import type {
  AiCheckView,
  AiFailedHold,
  ChatQueueHold,
  FreeCoachView,
} from "@enduragent/coach-contract";
import { freeCoachUsedUp } from "../free-coach/terms";
import type { FreeModelOfferReason, OpenRouterFreeRouteView } from "./bridge";

export type SetupStatus = "checking" | "loaded" | "unavailable";

export type CoachAiConnection = "none" | "connecting" | "connected";

export type TrainingSource = "intervals" | "files";

export type CoachSignInProvider = "openrouter" | "chatgpt" | "free-coach";

const FREE_COACH_PROVIDER = "enduragent-free";

export interface FreeCoachSetupFacts {
  readonly freeCoachOutWithoutKey: boolean;
  readonly freeCoachSigningIn: boolean;
  readonly freeCoachCredits: number | null;
  readonly freeCoachKeyed: boolean;
  readonly freeCoachUnselected: boolean;
}

export function freeCoachKeyed(feed: FreeCoachView | undefined): boolean {
  return feed?.selected === true && feed.keyStored;
}

export function freeCoachSetupFacts(
  feed: FreeCoachView | undefined,
  signInRunning: boolean,
): FreeCoachSetupFacts {
  const selected = feed?.selected === true;
  return {
    freeCoachOutWithoutKey: selected && feed?.state === "out-of-credits" && !feed.keyStored,
    freeCoachSigningIn: feed?.signIn != null || signInRunning,
    freeCoachCredits: feed?.credits ?? null,
    freeCoachKeyed: freeCoachKeyed(feed),
    freeCoachUnselected: feed !== undefined && !selected,
  };
}

export interface CoachSetupInputs {
  readonly languageDone: boolean;
  readonly setupStatus: SetupStatus;
  readonly ai: CoachAiConnection;
  readonly aiProvider: string | null;
  readonly training: TrainingSource | null;
  readonly aiConnectedAtMs: number | null;
  readonly trainingConnectedAtMs: number | null;
  readonly ridesChipDismissed: boolean;
  readonly usageLine: boolean;
  readonly hold: ChatQueueHold | null;
  readonly signIn: CoachSignInProvider | null;
  readonly conversationEmpty: boolean;
  readonly openRouter: OpenRouterFreeRouteView | null;
  readonly freeModelBlocked: boolean;
  readonly aiCheck?: AiCheckView["status"] | null;
  readonly freeCoachOutWithoutKey?: boolean;
  readonly freeCoachSigningIn?: boolean;
  readonly freeCoachCredits?: number | null;
  readonly freeCoachKeyed?: boolean;
  readonly freeCoachUnselected?: boolean;
}

export type CoachAiReceiptState =
  | "connected"
  | "checking"
  | "not-answering"
  | "unreachable"
  | "refused"
  | "other-device"
  | "key-failed"
  | "no-credits-yet"
  | "credits-ran-out"
  | "free-coach-not-enough"
  | "free-blocked";

export type CoachReceipt =
  | {
      readonly kind: "ai";
      readonly provider: string;
      readonly occurredAtMs: number | null;
      readonly state: CoachAiReceiptState;
    }
  | { readonly kind: "training"; readonly source: TrainingSource; readonly occurredAtMs: number };

export interface CoachSetupCardView {
  readonly status: Exclude<SetupStatus, "checking">;
  readonly trainingRow: boolean;
  readonly usageLine: boolean;
}

export type CoachStarters = "with-rides" | "without-rides";

export interface CoachSetupView {
  readonly setupCard: CoachSetupCardView | null;
  readonly ridesChip: boolean;
  readonly aiNeededCard: "choose" | "connecting" | null;
  readonly keyNotice: AiFailedHold | null;
  readonly freeOffer: FreeModelOfferReason | null;
  readonly freeModelInUse: boolean;
  readonly freeModelBlocked: boolean;
  readonly waitingMessage: "no-ai" | "ai-failed" | "free-offer" | null;
  readonly chooser: "setup-row" | "ai-needed-card" | "key-notice" | "free-model-card" | null;
  readonly receipts: readonly CoachReceipt[];
  readonly starters: CoachStarters | null;
}

const NO_RECEIPTS: readonly CoachReceipt[] = Object.freeze([]);

function freeCoachOutReceipt(credits: number | null): CoachAiReceiptState {
  return freeCoachUsedUp(credits) ? "credits-ran-out" : "free-coach-not-enough";
}

function freeCoachHoldReceipt(hold: AiFailedHold, credits: number | null): CoachAiReceiptState {
  if (hold.errorKind === "billing") return freeCoachOutReceipt(credits);
  return hold.errorKind === "auth" ? "other-device" : "connected";
}

function checkedReceipt(check: CoachSetupInputs["aiCheck"]): CoachAiReceiptState {
  switch (check) {
    case "checking":
    case "not-answering":
    case "unreachable":
    case "refused":
      return check;
    default:
      return "connected";
  }
}

export function coachSetupView(input: CoachSetupInputs): CoachSetupView {
  if (!input.languageDone) {
    return {
      setupCard: null,
      ridesChip: false,
      aiNeededCard: null,
      keyNotice: null,
      freeOffer: null,
      freeModelInUse: false,
      freeModelBlocked: false,
      waitingMessage: null,
      chooser: null,
      receipts: NO_RECEIPTS,
      starters: null,
    };
  }
  const loaded = input.setupStatus === "loaded";
  const keyedFirst = input.ai !== "connected" && input.freeCoachKeyed === true;
  const aiProvider = keyedFirst ? FREE_COACH_PROVIDER : input.aiProvider;
  const aiSaved = loaded && (input.ai === "connected" || keyedFirst);
  const outWithoutKey = loaded && !aiSaved && input.freeCoachOutWithoutKey === true;
  const waitsForAi = loaded && !aiSaved && input.hold?.kind === "no-ai";
  const failed = aiSaved && input.hold?.kind === "ai-failed" ? input.hold : null;
  const freeCoachHold = failed?.provider === FREE_COACH_PROVIDER;
  const freeCoachCredits = input.freeCoachCredits ?? null;
  const signingIn = input.signIn !== null || (input.freeCoachSigningIn === true && !freeCoachHold);
  const freeRoute = aiSaved && aiProvider === "openrouter" ? input.openRouter : null;
  const freeOffer =
    failed !== null &&
    failed.provider === "openrouter" &&
    failed.errorKind === "billing" &&
    freeRoute !== null &&
    !freeRoute.inUse &&
    !signingIn
      ? freeRoute.offer
      : null;
  const freeModelBlocked = aiSaved && failed === null && input.freeModelBlocked;
  const freeModelInUse =
    freeRoute !== null && freeRoute.inUse && input.hold === null && !freeModelBlocked;
  const waitingMessage = waitsForAi
    ? "no-ai"
    : freeOffer !== null
      ? "free-offer"
      : failed !== null
        ? "ai-failed"
        : null;
  const aiNeededCard =
    waitingMessage === null || outWithoutKey
      ? null
      : signingIn
        ? "connecting"
        : waitsForAi
          ? "choose"
          : null;
  const keyNotice = failed !== null && !signingIn && freeOffer === null ? failed : null;
  const setupCard: CoachSetupCardView | null =
    input.setupStatus === "checking" || aiSaved || outWithoutKey
      ? null
      : {
          status: input.setupStatus,
          trainingRow: !loaded || input.training === null,
          usageLine: input.usageLine,
        };
  const receipts: CoachReceipt[] = [];
  if (failed !== null) {
    receipts.push({
      kind: "ai",
      provider: failed.provider,
      occurredAtMs: input.aiConnectedAtMs,
      state: freeCoachHold
        ? freeCoachHoldReceipt(failed, freeCoachCredits)
        : freeOffer === "never-paid"
          ? "no-credits-yet"
          : freeOffer === "payment-required"
            ? "credits-ran-out"
            : "key-failed",
    });
  } else if (outWithoutKey) {
    receipts.push({
      kind: "ai",
      provider: FREE_COACH_PROVIDER,
      occurredAtMs: input.aiConnectedAtMs,
      state: freeCoachOutReceipt(freeCoachCredits),
    });
  } else if (aiSaved && aiProvider !== null && input.aiConnectedAtMs !== null) {
    receipts.push({
      kind: "ai",
      provider: aiProvider,
      occurredAtMs: input.aiConnectedAtMs,
      state: freeModelBlocked ? "free-blocked" : checkedReceipt(input.aiCheck),
    });
  }
  const aiReceipt = receipts[0];
  if (input.freeCoachUnselected === true && aiReceipt?.kind === "ai") {
    if (aiReceipt.provider === FREE_COACH_PROVIDER) receipts.pop();
  }
  if (loaded && input.training !== null && input.trainingConnectedAtMs !== null) {
    receipts.push({
      kind: "training",
      source: input.training,
      occurredAtMs: input.trainingConnectedAtMs,
    });
  }
  return {
    setupCard,
    ridesChip:
      aiSaved &&
      failed === null &&
      !freeModelBlocked &&
      input.training === null &&
      !input.ridesChipDismissed,
    aiNeededCard,
    keyNotice,
    freeOffer,
    freeModelInUse,
    freeModelBlocked,
    waitingMessage,
    chooser:
      aiNeededCard !== null
        ? "ai-needed-card"
        : keyNotice !== null
          ? "key-notice"
          : freeOffer !== null
            ? "free-model-card"
            : setupCard !== null && loaded && input.ai === "none"
              ? "setup-row"
              : null,
    receipts: receipts.length === 0 ? NO_RECEIPTS : receipts,
    starters:
      aiSaved && input.hold === null && input.conversationEmpty
        ? input.training === null
          ? "without-rides"
          : "with-rides"
        : null,
  };
}
