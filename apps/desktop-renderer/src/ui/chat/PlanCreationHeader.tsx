import type { PlanCreationCardModel } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { useEffect, useRef, type ReactElement } from "react";
import { Button } from "@enduragent/ui";
import { useEnduragentStore } from "../../state/store";
import { HeaderSubtitle } from "../Page";
import { commitmentSummaryId } from "./PlanCreationDraftCards";
import { creationProgressCopy } from "./plan-creation-progress";
import { useChatDate } from "./use-chat-date";

function usePlanCreationChrome(): {
  readonly model: PlanCreationCardModel;
  readonly title: string;
  readonly status: string;
  readonly summary: string;
  readonly buildDraft: boolean;
  readonly canContinue: boolean;
} | null {
  const phrasebook = usePhrasebook();
  const formatDate = useChatDate();
  const model = useEnduragentStore((state) => state.chat.planCreation);
  const paused = useEnduragentStore((state) => state.chat.planCreationPaused);
  const library = useEnduragentStore((state) => state.planLibrary.value);
  if (model === null) return null;
  const copy = creationProgressCopy({
    model,
    paused,
    libraryLoaded: library !== null,
    activePlanName: library?.active?.name ?? null,
    formatDate,
    phrasebook,
  });
  return {
    model,
    ...copy,
    buildDraft: model.readiness === "ready" && model.draft === null,
    canContinue: paused && model.openQuestion !== null,
  };
}

export function PlanCreationSubtitle(props: { readonly id?: string } = {}): ReactElement | null {
  const { say } = usePhrasebook();
  const chrome = usePlanCreationChrome();
  if (chrome === null) return null;
  const full = `${say("chat.planCreation.title")} · ${chrome.title} · ${chrome.status} · ${chrome.summary}`;
  return (
    <HeaderSubtitle id={props.id} textClassName="leading-4 text-ink-2" title={full}>
      <span data-parity="progress.eyebrow">{say("chat.planCreation.title")}</span>
      {" · "}
      <span data-parity="progress.title">{chrome.title}</span>
      {" · "}
      <span data-parity="progress.status">{chrome.status}</span>
      {" · "}
      <span data-parity="progress.summary">{chrome.summary}</span>
    </HeaderSubtitle>
  );
}

export function PlanCreationHeaderActions(): ReactElement | null {
  const { say } = usePhrasebook();
  const chrome = usePlanCreationChrome();
  const actions = useEnduragentStore((state) => state.chatActions);
  const busy = useEnduragentStore((state) => state.chat.planCreationBusy);
  const editingKey = useEnduragentStore((state) => state.chat.planCreationEditingKey);
  const focusRequest = useEnduragentStore((state) => state.chat.planCreationFocusRequest);
  const discardButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusRequest?.target === "discard") {
      queueMicrotask(() => discardButton.current?.focus());
    }
  }, [focusRequest?.revision, focusRequest?.target]);
  if (chrome === null) return null;
  return (
    <div className="flex shrink-0 flex-nowrap items-center gap-2" data-parity="progress.actions">
      <Button
        ref={discardButton}
        type="button"
        size="xs"
        variant="destructive"
        className="border-[color-mix(in_srgb,var(--danger)_52%,var(--line))] bg-transparent"
        data-plan-creation-discard={chrome.model.creationId}
        aria-haspopup="dialog"
        disabled={busy || actions === null}
        onClick={() => actions?.openPlanCreationDiscard()}
      >
        {say("chat.planCreation.discard")}
      </Button>
      {chrome.buildDraft ? (
        <Button
          type="button"
          size="xs"
          disabled={
            actions === null ||
            busy ||
            editingKey !== null ||
            chrome.model.pendingCommitment !== null ||
            chrome.model.pendingCheck !== null
          }
          aria-describedby={
            chrome.model.pendingCommitment === null && chrome.model.pendingCheck === null
              ? undefined
              : commitmentSummaryId(chrome.model)
          }
          onClick={() => actions?.buildPlanCreationDraft()}
        >
          {say("chat.planCreation.buildDraft")}
        </Button>
      ) : null}
      {chrome.canContinue ? (
        <Button
          type="button"
          size="xs"
          variant="default"
          disabled={actions === null || busy}
          onClick={() => actions?.continuePlanCreation()}
        >
          {say("chat.planCreation.continue")}
        </Button>
      ) : null}
    </div>
  );
}
