import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { ExternalLink } from "lucide-react";
import { useEffect, useId, useRef, type ReactElement, type ReactNode, type RefObject } from "react";
import { freeCoachView } from "../../free-coach/view";
import { useEnduragentStore } from "../../state/store";
import { FREE_COACH_COPY } from "./copy";
import {
  beginDelete,
  closeDeleteDialog,
  consumeDeleteFocus,
  useDeleteDialog,
  type DeleteOrigin,
} from "./delete-dialog-state";
import { GoogleWaitStatus } from "./GoogleWaitStatus";
import { followFocus, moveFocus } from "../focus-landing";

export function focusGoogleWaitCancel(
  scope: HTMLElement | null,
  leaving: HTMLElement | null,
): void {
  moveFocus(scope?.querySelector<HTMLElement>("[data-google-wait-cancel]:not(:disabled)") ?? null, {
    leaving,
  });
}

function DeleteFrame(props: {
  readonly titleId: string;
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div
      ref={props.frame}
      data-inline-confirmation="delete-enduragent-account"
      className="flex w-full items-start gap-[11px] bg-sunk px-[15px] py-3"
    >
      <span className="w-4.5 shrink-0" />
      <div role="group" aria-labelledby={props.titleId} className="flex min-w-0 flex-1">
        {props.children}
      </div>
    </div>
  );
}

function DeleteTitle(props: { readonly id: string }): ReactElement {
  const { say } = usePhrasebook();
  return (
    <h3 id={props.id} className="m-0 text-sm font-medium text-ink">
      {say(FREE_COACH_COPY.deleteTitle)}
    </h3>
  );
}

function editing(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  return element.matches("input, textarea, select") || element.isContentEditable;
}

function useEscapeToClose(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || editing(document.activeElement)) return;
      event.preventDefault();
      closeDeleteDialog();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [active]);
}

export function useDeleteEntryFocus(
  origin: DeleteOrigin,
  entry: RefObject<HTMLButtonElement | null>,
  disabled: boolean,
): void {
  const focus = useDeleteDialog((dialog) => (dialog.origin === origin ? dialog.focus : null));
  useEffect(() => {
    if (focus !== "entry" || disabled || entry.current === null) return;
    consumeDeleteFocus();
    followFocus(entry.current);
  }, [disabled, entry, focus]);
}

export function DeleteAccountDialog(props: { readonly origin: DeleteOrigin }): ReactElement | null {
  const { say } = usePhrasebook();
  const dialog = useDeleteDialog();
  const view = useEnduragentStore(freeCoachView);
  const titleId = useId();
  const frame = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const own = dialog.origin === props.origin;
  const step = own ? dialog.step : "closed";
  const waiting = step === "running" && view.erase?.phase === "google-for-erase";
  const blocked = view.signIn !== null || view.flows.running !== null;

  useEscapeToClose(step === "confirm" || step === "failed");
  useEffect(() => {
    if (step === "confirm") followFocus(cancel.current);
  }, [step]);
  useEffect(() => {
    if (step !== "running") return;
    if (waiting) focusGoogleWaitCancel(frame.current, frame.current);
    else moveFocus(retry.current, { leaving: frame.current });
  }, [step, waiting]);
  useEffect(() => {
    if (step !== "failed" || dialog.focus !== "retry") return;
    consumeDeleteFocus();
    followFocus(retry.current);
  }, [dialog.focus, step]);

  if (step === "closed" || step === "erased") return null;

  if (waiting) {
    return (
      <DeleteFrame titleId={titleId} frame={frame}>
        <GoogleWaitStatus
          placement="delete"
          line={FREE_COACH_COPY.deleteGoogleWait}
          heading={<DeleteTitle id={titleId} />}
        />
      </DeleteFrame>
    );
  }

  const failed = step === "failed";
  const running = step === "running";
  const confirmLabel = failed
    ? say("setup.openrouter.tryAgain")
    : running
      ? say(FREE_COACH_COPY.deleteBusy)
      : say(view.keyStored ? FREE_COACH_COPY.deleteConfirm : FREE_COACH_COPY.deleteGoogleButton);
  return (
    <DeleteFrame titleId={titleId} frame={frame}>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-7 gap-y-3">
        <div className="min-w-52 flex-1">
          <DeleteTitle id={titleId} />
          {failed ? (
            <p role="alert" className="mt-1 mb-0 text-xs text-danger">
              {say(FREE_COACH_COPY.deleteFailed)}
            </p>
          ) : (
            <p className="mt-1 mb-0 text-xs text-ink-2">{say(FREE_COACH_COPY.deleteCopy)}</p>
          )}
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <Button
            ref={cancel}
            type="button"
            variant="ghost"
            size="sm"
            data-usage="free-coach.delete-account.cancel"
            disabled={running}
            onClick={closeDeleteDialog}
          >
            {say("common.cancel")}
          </Button>
          <Button
            ref={retry}
            type="button"
            variant="destructive-solid"
            data-usage="free-coach.delete-account.confirm"
            size="sm"
            aria-disabled={running ? "true" : undefined}
            disabled={!running && blocked}
            onClick={() => {
              if (!running) beginDelete(useEnduragentStore);
            }}
          >
            {confirmLabel}
            {(failed && dialog.google) || (!failed && !running && !view.keyStored) ? (
              <ExternalLink aria-hidden="true" />
            ) : null}
          </Button>
        </div>
      </div>
    </DeleteFrame>
  );
}
