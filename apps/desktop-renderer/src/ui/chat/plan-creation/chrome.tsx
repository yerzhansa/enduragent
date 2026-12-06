import { usePhrasebook } from "@enduragent/i18n/react";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@enduragent/ui";
import { useEnduragentStore } from "../../../state/store";
import { HeaderSubtitle } from "../../Page";
import { chatFeedbackMessage } from "../copy";
import { usePlanCreationText } from "./text";

export function PlanCreationSubtitle(props: { readonly id?: string }): ReactElement | null {
  const text = usePlanCreationText();
  const { say, whole } = text;
  const model = useEnduragentStore((state) => state.chat.planCreation);
  const editing = useEnduragentStore((state) => state.chat.planCreationEditing);
  const library = useEnduragentStore((state) => state.planLibrary.value);
  if (model === null) return null;
  const step = editing ?? model.step;
  const title = text.goalName(model);
  const status =
    step === "draft"
      ? say("chat.planCreation.draftReady")
      : say("chat.planCreation.stepStatus", {
          step: whole(step === "goal" ? 1 : step === "week" ? 2 : 3),
        });
  const activePlan =
    library === null
      ? ""
      : library.active == null
        ? say("chat.planCreation.noActivePlan")
        : say("chat.planCreation.activePlanRunning", { name: library.active.name });
  const eyebrow = say("chat.planCreation.title");
  return (
    <HeaderSubtitle
      id={props.id}
      textClassName="leading-4 text-ink-2"
      title={`${eyebrow} · ${title} · ${status}${activePlan}`}
    >
      <span data-parity="progress.eyebrow">{eyebrow}</span>
      {" · "}
      <span data-parity="progress.title">{title}</span>
      {" · "}
      <span data-parity="progress.status">
        {status}
        {activePlan}
      </span>
    </HeaderSubtitle>
  );
}

export function PlanCreationHeaderActions(): ReactElement | null {
  const { say } = usePhrasebook();
  const model = useEnduragentStore((state) => state.chat.planCreation);
  const actions = useEnduragentStore((state) => state.chatActions);
  const busy = useEnduragentStore((state) => state.chat.planCreationBusy);
  const focusRequest = useEnduragentStore((state) => state.chat.planCreationFocusRequest);
  const discardButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusRequest?.target === "discard") {
      queueMicrotask(() => discardButton.current?.focus());
    }
  }, [focusRequest?.revision, focusRequest?.target]);
  if (model === null) return null;
  return (
    <div className="flex shrink-0 flex-nowrap items-center gap-2" data-parity="progress.actions">
      <Button
        ref={discardButton}
        type="button"
        size="xs"
        variant="destructive"
        className="border-[color-mix(in_srgb,var(--danger)_52%,var(--line))] bg-transparent"
        data-plan-creation-discard={model.creationId}
        aria-haspopup="dialog"
        disabled={busy || actions === null}
        onClick={() => actions?.openPlanCreationDiscard()}
      >
        {say("chat.planCreation.discard")}
      </Button>
    </div>
  );
}

export function PlanCreationDiscardDialog(): ReactElement {
  const { say } = usePhrasebook();
  const open = useEnduragentStore((state) => state.chat.planCreationDiscardConfirmationOpen);
  const busy = useEnduragentStore((state) => state.chat.planCreationBusy);
  const error = useEnduragentStore((state) => state.chat.planCreationError);
  const errorMessage = error === null ? null : chatFeedbackMessage(error);
  const actions = useEnduragentStore((state) => state.chatActions);
  const keepCreating = useRef<HTMLButtonElement>(null);
  const cancelDiscard = useCallback((): void => {
    actions?.cancelPlanCreationDiscard();
  }, [actions]);
  const confirmDiscard = useCallback((): void => {
    actions?.confirmPlanCreationDiscard();
  }, [actions]);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) cancelDiscard();
      }}
    >
      <DialogContent
        className="w-[min(420px,calc(100vw-32px))] max-w-none gap-0 border-line p-4 shadow-elev-4 sm:max-w-none"
        showCloseButton={false}
        initialFocus={keepCreating}
        finalFocus={false}
        aria-busy={busy ? "true" : undefined}
      >
        <DialogHeader className="gap-0">
          <DialogTitle className="mt-0 mb-inset text-lg font-semibold">
            {say("chat.planCreation.discardTitle")}
          </DialogTitle>
          <DialogDescription className="m-0 leading-5">
            {say("chat.planCreation.discardDetail")}
          </DialogDescription>
        </DialogHeader>
        {error === null ? null : (
          <p className="mt-inset mb-0 text-xs text-danger" role="alert">
            {errorMessage === null ? error : say(errorMessage)}
          </p>
        )}
        <DialogFooter className="mx-0 mt-row mb-0 flex-row justify-end rounded-none border-0 bg-transparent p-0">
          <DialogClose
            render={
              <Button
                ref={keepCreating}
                variant="outline"
                className="border-line bg-surface"
                size="default"
                disabled={busy || actions === null}
              />
            }
          >
            {say("chat.planCreation.keepCreating")}
          </DialogClose>
          <Button
            variant="destructive-solid"
            size="default"
            disabled={busy || actions === null}
            onClick={confirmDiscard}
          >
            {say("chat.planCreation.discardCreation")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PlanCreationActivateDialog(): ReactElement | null {
  const { say } = usePhrasebook();
  const open = useEnduragentStore((state) => state.chat.planCreationActivateConfirmationOpen);
  const busy = useEnduragentStore((state) => state.chat.planCreationBusy);
  const error = useEnduragentStore((state) => state.chat.planCreationError);
  const errorMessage = error === null ? null : chatFeedbackMessage(error);
  const actions = useEnduragentStore((state) => state.chatActions);
  const knowledge = useEnduragentStore((state) => state.chat.planCreationActivePlanKnowledge);
  const calendarWindow = useEnduragentStore((state) => {
    const creation = state.planLibrary.value?.creation;
    return creation != null && creation.creationId === state.chat.planCreation?.creationId
      ? creation.calendarWindow
      : (state.chat.planCreation?.calendarWindow ?? null);
  });

  const library = useEnduragentStore((state) => state.planLibrary.value);
  const libraryStatus = useEnduragentStore((state) => state.planLibrary.status);
  const activePlanName = library?.active?.name ?? null;
  const libraryActions = useEnduragentStore((state) => state.planLibraryActions);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [connection, setConnection] = useState<"checking" | "fresh" | "stale">("checking");
  useEffect(() => {
    if (!open) {
      setConnection("checking");
      return;
    }
    if (libraryActions === null) {
      setConnection("stale");
      return;
    }
    let cancelled = false;
    setConnection("checking");
    libraryActions.refresh().then(
      () => {
        if (!cancelled) setConnection("fresh");
      },
      () => {
        if (!cancelled) setConnection("stale");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, libraryActions]);
  const cancelActivation = useCallback((): void => {
    actions?.cancelPlanCreationActivate();
  }, [actions]);
  const confirmActivation = useCallback((): void => {
    actions?.confirmPlanCreationActivate();
  }, [actions]);

  if (knowledge.kind === "unknown") return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) cancelActivation();
      }}
    >
      <DialogContent
        className="w-[min(420px,calc(100vw-32px))] max-w-none gap-0 border-line p-4 shadow-elev-4 sm:max-w-none"
        showCloseButton={false}
        initialFocus={cancelButton}
        finalFocus={false}
        aria-busy={busy ? "true" : undefined}
      >
        <DialogHeader className="gap-0">
          <DialogTitle className="mt-0 mb-inset text-lg font-semibold">
            {activePlanName === null
              ? say("chat.planCreation.activateTitle")
              : say("chat.planCreation.replaceTitle")}
          </DialogTitle>
          <DialogDescription className="m-0 leading-5">
            {activePlanName === null
              ? say("chat.planCreation.activateDetail")
              : say("chat.planCreation.replaceDetail", { name: activePlanName })}
          </DialogDescription>
          {connection === "checking" ? null : (
            <p className="mt-inset mb-0 text-sm leading-5 text-ink-2">
              {calendarWindow !== null
                ? activePlanName === null
                  ? say("chat.planCreation.syncToday")
                  : say("chat.planCreation.syncTomorrow")
                : say("chat.planCreation.syncWait", { service: "intervals.icu" })}
            </p>
          )}
        </DialogHeader>
        {error === null ? null : (
          <p className="mt-inset mb-0 text-xs text-danger" role="alert">
            {errorMessage === null ? error : say(errorMessage)}
          </p>
        )}
        <DialogFooter className="mx-0 mt-row mb-0 flex-row justify-end rounded-none border-0 bg-transparent p-0">
          <DialogClose
            render={
              <Button
                ref={cancelButton}
                variant="outline"
                className="border-line bg-surface"
                size="default"
                disabled={busy || actions === null}
              />
            }
          >
            {say("chat.planCreation.cancel")}
          </DialogClose>
          <Button
            variant="default"
            size="default"
            disabled={
              busy ||
              actions === null ||
              connection !== "fresh" ||
              libraryStatus !== "ready" ||
              library === null
            }
            onClick={confirmActivation}
          >
            {activePlanName === null
              ? say("chat.planCreation.activate")
              : say("chat.planCreation.activateNew")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PlanCreationDiscardConsequence(props: { readonly eventId: string }): ReactElement {
  const { say } = usePhrasebook();
  return (
    <article
      className="block gap-row rounded-ctl bg-surface-2 p-row"
      data-plan-creation-discard-event={props.eventId}
      data-parity="discarded.record"
    >
      <strong className="text-sm font-semibold leading-5">
        {say("chat.planCreation.discarded")}
      </strong>
      <p className="mt-1 mb-0 text-xs leading-4 text-ink-2">
        {say("chat.planCreation.discardConsequence")}
      </p>
    </article>
  );
}
