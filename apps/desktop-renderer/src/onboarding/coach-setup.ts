import type { ChatQueueHold } from "@enduragent/coach-contract";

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
  | { readonly kind: "ai"; readonly provider: string; readonly occurredAtMs: number }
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
  readonly chooser: "setup-row" | "ai-needed-card" | null;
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
      chooser: null,
      receipts: NO_RECEIPTS,
      starters: null,
    };
  }
  const loaded = input.setupStatus === "loaded";
  const aiSaved = loaded && input.ai === "connected";
  const aiNeededCard =
    loaded && !aiSaved && input.hold?.kind === "no-ai"
      ? input.signIn === null
        ? "choose"
        : "connecting"
      : null;
  const setupCard: CoachSetupCardView | null =
    input.setupStatus === "checking" || aiSaved
      ? null
      : {
          status: input.setupStatus,
          trainingRow: !loaded || input.training === null,
          usageLine: input.usageLine,
        };
  const receipts: CoachReceipt[] = [];
  if (aiSaved && input.aiProvider !== null && input.aiConnectedAtMs !== null) {
    receipts.push({ kind: "ai", provider: input.aiProvider, occurredAtMs: input.aiConnectedAtMs });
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
    ridesChip: aiSaved && input.training === null && !input.ridesChipDismissed,
    aiNeededCard,
    chooser:
      aiNeededCard !== null
        ? "ai-needed-card"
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
