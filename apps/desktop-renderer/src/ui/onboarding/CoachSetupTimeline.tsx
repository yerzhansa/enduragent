import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { X } from "lucide-react";
import type { ReactElement } from "react";
import { ONBOARDING_LLM_PROVIDER_LABELS } from "../../onboarding/constants";
import type { CoachReceipt } from "../../onboarding/coach-setup";
import { useEnduragentStore } from "../../state/store";
import { ReceiptRow } from "../kit-next/timeline";
import { providerLabelMessage } from "../settings/copy";
import { COACH_RECEIPT_COPY, COACH_SETUP_COPY } from "./copy";

const RECEIPT_PROVIDER_NAMES: Readonly<Record<string, string>> = {
  "claude-cli": "Claude Code",
  "openai-codex": "ChatGPT",
  openrouter: "OpenRouter",
};

export function useCoachProviderName(): (provider: string) => string {
  const { say } = usePhrasebook();
  return (provider) => {
    const fixed = RECEIPT_PROVIDER_NAMES[provider];
    const label =
      ONBOARDING_LLM_PROVIDER_LABELS[provider as keyof typeof ONBOARDING_LLM_PROVIDER_LABELS];
    const message = label === undefined ? null : providerLabelMessage(label);
    return fixed ?? (message === null ? (label ?? provider) : say(message));
  };
}

export function CoachSetupReceipt(props: { readonly receipt: CoachReceipt }): ReactElement {
  const { say } = usePhrasebook();
  const providerName = useCoachProviderName();
  const { receipt } = props;
  let text: string;
  if (receipt.kind === "training") {
    text = say(
      receipt.source === "intervals" ? COACH_RECEIPT_COPY.intervals : COACH_RECEIPT_COPY.files,
    );
  } else {
    const name = providerName(receipt.provider);
    text = say(
      receipt.keyFailed ? COACH_RECEIPT_COPY.aiKeyFailed(name) : COACH_RECEIPT_COPY.ai(name),
    );
  }
  return (
    <ReceiptRow
      data-coach-card-receipt={`setup-${receipt.kind}`}
      tone={receipt.kind === "ai" && receipt.keyFailed ? "warning" : "success"}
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
        <Button type="button" variant="outline" size="xs" onClick={requestIntervalsSignIn}>
          {say(COACH_SETUP_COPY.connectIntervals)}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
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
          aria-label={say(COACH_SETUP_COPY.dismissRides)}
          onClick={() => {
            dismiss();
            document.querySelector<HTMLElement>("#message")?.focus();
          }}
        >
          <X aria-hidden="true" />
        </Button>
      </span>
    </section>
  );
}
