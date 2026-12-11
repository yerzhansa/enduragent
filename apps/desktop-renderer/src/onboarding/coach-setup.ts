import type { AiFailedHold, ChatQueueHold } from "@enduragent/coach-contract";

export type SetupStatus = "checking" | "loaded" | "unavailable";

export type CoachAiConnection = "none" | "connecting" | "connected";

export type TrainingSource = "intervals" | "files";

export type CoachSignInProvider = "openrouter" | "chatgpt";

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
}

export type CoachReceipt =
  | {
      readonly kind: "ai";
      readonly provider: string;
      readonly occurredAtMs: number | null;
      readonly keyFailed: boolean;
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
  readonly waitingMessage: "no-ai" | "ai-failed" | null;
  readonly chooser: "setup-row" | "ai-needed-card" | "key-notice" | null;
  readonly receipts: readonly CoachReceipt[];
  readonly starters: CoachStarters | null;
}

const NO_RECEIPTS: readonly CoachReceipt[] = Object.freeze([]);

export function coachSetupView(input: CoachSetupInputs): CoachSetupView {
  if (!input.languageDone) {
    return {
      setupCard: null,
      ridesChip: false,
      aiNeededCard: null,
      keyNotice: null,
      waitingMessage: null,
      chooser: null,
      receipts: NO_RECEIPTS,
      starters: null,
    };
  }
  const loaded = input.setupStatus === "loaded";
  const aiSaved = loaded && input.ai === "connected";
  const waitsForAi = loaded && !aiSaved && input.hold?.kind === "no-ai";
  const failed = aiSaved && input.hold?.kind === "ai-failed" ? input.hold : null;
  const signingIn = input.signIn !== null;
  const waitingMessage = waitsForAi ? "no-ai" : failed !== null ? "ai-failed" : null;
  const aiNeededCard =
    waitingMessage === null ? null : signingIn ? "connecting" : waitsForAi ? "choose" : null;
  const keyNotice = failed !== null && !signingIn ? failed : null;
  const setupCard: CoachSetupCardView | null =
    input.setupStatus === "checking" || aiSaved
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
      keyFailed: true,
    });
  } else if (aiSaved && input.aiProvider !== null && input.aiConnectedAtMs !== null) {
    receipts.push({
      kind: "ai",
      provider: input.aiProvider,
      occurredAtMs: input.aiConnectedAtMs,
      keyFailed: false,
    });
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
    ridesChip: aiSaved && failed === null && input.training === null && !input.ridesChipDismissed,
    aiNeededCard,
    keyNotice,
    waitingMessage,
    chooser:
      aiNeededCard !== null
        ? "ai-needed-card"
        : keyNotice !== null
          ? "key-notice"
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
