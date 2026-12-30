import type { Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { X } from "lucide-react";
import type { ReactElement } from "react";
import { FREE_COACH_NAME } from "../../free-coach/terms";
import { ONBOARDING_LLM_PROVIDER_LABELS } from "../../onboarding/constants";
import type { CoachAiReceiptState, CoachReceipt } from "../../onboarding/coach-setup";
import { useEnduragentStore } from "../../state/store";
import { messageBox } from "../coach-chat/message-box";
import { FREE_COACH_COPY } from "../free-coach/copy";
import { ReceiptRow, type ReceiptTone } from "../kit-next/timeline";
import { providerLabelMessage } from "../settings/copy";
import { COACH_RECEIPT_COPY, COACH_SETUP_COPY } from "./copy";
import { landFocus } from "../focus-landing";

const RECEIPT_PROVIDER_NAMES: Readonly<Record<string, string>> = {
  "claude-cli": "Claude Code",
  "openai-codex": "ChatGPT",
  openrouter: "OpenRouter",
  "enduragent-free": FREE_COACH_NAME,
};

export function receiptProviderName(provider: string, say: (message: Message) => string): string {
  const fixed = RECEIPT_PROVIDER_NAMES[provider];
  const label =
    ONBOARDING_LLM_PROVIDER_LABELS[provider as keyof typeof ONBOARDING_LLM_PROVIDER_LABELS];
  const message = label === undefined ? null : providerLabelMessage(label);
  return fixed ?? (message === null ? (label ?? provider) : say(message));
}

export function useCoachProviderName(): (provider: string) => string {
  const { say } = usePhrasebook();
  return (provider) => receiptProviderName(provider, say);
}

export function coachReceiptMessage(receipt: CoachReceipt, providerName: string): Message {
  if (receipt.kind === "training") {
    return receipt.source === "intervals" ? COACH_RECEIPT_COPY.intervals : COACH_RECEIPT_COPY.files;
  }
  if (receipt.state === "other-device") return FREE_COACH_COPY.receiptOtherDevice;
  if (receipt.state === "free-coach-not-enough") return FREE_COACH_COPY.receiptNotEnough;
  return COACH_RECEIPT_COPY[receipt.state](providerName);
}

const AI_RECEIPT_TONES = {
  connected: "success",
  checking: "neutral",
  "not-answering": "warning",
  unreachable: "warning",
  refused: "warning",
  "other-device": "warning",
  "key-failed": "warning",
  "no-credits-yet": "warning",
  "credits-ran-out": "warning",
  "free-coach-not-enough": "warning",
  "free-blocked": "danger",
} as const satisfies Record<CoachAiReceiptState, ReceiptTone>;

export function CoachSetupReceipt(props: { readonly receipt: CoachReceipt }): ReactElement {
  const { say } = usePhrasebook();
  const providerName = useCoachProviderName();
  const { receipt } = props;
  const text = say(
    coachReceiptMessage(receipt, receipt.kind === "ai" ? providerName(receipt.provider) : ""),
  );
  return (
    <ReceiptRow
      data-coach-card-receipt={`setup-${receipt.kind}`}
      data-receipt-state={receipt.kind === "ai" ? receipt.state : undefined}
      tone={receipt.kind === "ai" ? AI_RECEIPT_TONES[receipt.state] : "success"}
      role="status"
    >
      {text}
    </ReceiptRow>
  );
}

export function RidesChip(): ReactElement {
  const { say } = usePhrasebook();
  const actions = useEnduragentStore((state) => state.onboardingActions);
  const requestIntervalsSignIn = useEnduragentStore((state) => state.requestIntervalsSignIn);
  const dismiss = useEnduragentStore((state) => state.dismissRidesChip);
  const subtitle = say(COACH_SETUP_COPY.trainingSubtitle);
  return (
    <section
      aria-label={subtitle}
      data-coach-card="rides-chip"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-ctl border border-line bg-surface py-2 pr-2 pl-3.5"
    >
      <span className="min-w-0 flex-[1_1_260px] text-xs text-ink-2">{subtitle}</span>
      <span className="flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="xs"
          data-usage="setup.rides-chip.connect"
          onClick={requestIntervalsSignIn}
        >
          {say(COACH_SETUP_COPY.connectIntervals)}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          data-usage="setup.rides-chip.import"
          disabled={actions === null}
          onClick={() => actions?.chooseImportFiles()}
        >
          {say(COACH_SETUP_COPY.importFiles)}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-ink-2"
          data-usage="setup.rides-chip.dismiss"
          aria-label={say(COACH_SETUP_COPY.dismissRides)}
          onClick={() => {
            dismiss();
            const box = messageBox();
            landFocus(box);
          }}
        >
          <X aria-hidden="true" />
        </Button>
      </span>
    </section>
  );
}
