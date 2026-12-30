import { usePhrasebook } from "@enduragent/i18n/react";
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
import { useContext, useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import { useEnduragentStore } from "../../../state/store";
import { holdFocus, moveFocus } from "../../focus-landing";
import { handOffFocus } from "../line-focus";
import {
  ActivateOpenerContext,
  ENDED_LINE,
  openerOnPage,
  usePlanCreation,
  useScreen,
} from "./parts";
import { KeepFocusButton } from "../../kit-next/keep-focus";

function Confirm(props: {
  readonly kind: "discard" | "activate";
  readonly title: string;
  readonly detail: string;
  readonly notes?: readonly string[];
  readonly cancel: string;
  readonly confirm: ReactNode;
}): ReactElement {
  const { say } = usePhrasebook();
  const flow = usePlanCreation();
  const open = useScreen((screen) => screen.confirm === props.kind);
  const saving = useScreen((screen) => screen.saving);
  const error = useScreen((screen) => (screen.confirm === props.kind ? screen.error : null));
  const cancel = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const ended = useScreen((screen) => screen.ended !== null);
  const pressed = useContext(ActivateOpenerContext);
  useLayoutEffect(() => {
    const node = content.current;
    if (open || node === null || !node.contains(document.activeElement)) return;
    const log = document.querySelector<HTMLElement>('[role="log"]');
    if (ended) {
      handOffFocus(ENDED_LINE, node, log);
      return;
    }
    const opener =
      (props.kind === "activate" ? openerOnPage(pressed) : null) ??
      document.querySelector<HTMLElement>(`[data-opens-confirm="${props.kind}"]`);
    if (opener === null || opener.matches(":disabled")) holdFocus(node, log);
    else moveFocus(opener, { leaving: node });
  }, [open, ended, props.kind, pressed]);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) flow.closeConfirm();
      }}
    >
      <DialogContent
        ref={content}
        className="w-[min(420px,calc(100vw-32px))] max-w-none gap-0 border-line p-4 shadow-elev-4 sm:max-w-none"
        showCloseButton={false}
        initialFocus={cancel}
        finalFocus={false}
        aria-busy={saving ? "true" : undefined}
      >
        <DialogHeader className="gap-0">
          <DialogTitle className="mt-0 mb-inset text-lg font-semibold">{props.title}</DialogTitle>
          <DialogDescription className="m-0 leading-5">{props.detail}</DialogDescription>
          {props.notes?.map((note) => (
            <p key={note} className="mt-inset mb-0 text-sm leading-5 text-ink-2">
              {note}
            </p>
          ))}
        </DialogHeader>
        {error === null ? null : (
          <p className="mt-inset mb-0 text-xs text-danger" role="alert">
            {say(error)}
          </p>
        )}
        <DialogFooter className="mx-0 mt-row mb-0 flex-row justify-end rounded-none border-0 bg-transparent p-0">
          <DialogClose
            render={
              <Button
                ref={cancel}
                variant="outline"
                className="border-line bg-surface"
                data-usage="plan-creation.confirm.cancel"
                size="default"
                disabled={saving}
              />
            }
          >
            {props.cancel}
          </DialogClose>
          {props.confirm}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DiscardDialog(): ReactElement {
  const { say } = usePhrasebook();
  const flow = usePlanCreation();
  const saving = useScreen((screen) => screen.saving);
  return (
    <Confirm
      kind="discard"
      title={say("coachChat.planCreation.discardTitle")}
      detail={say("coachChat.planCreation.discardDetail")}
      cancel={say("coachChat.planCreation.keepCreating")}
      confirm={
        <KeepFocusButton
          variant="destructive-solid"
          data-usage="plan-creation.confirm.discard"
          size="default"
          disabled={saving}
          onClick={flow.discard}
        >
          {say("coachChat.planCreation.discardCreation")}
        </KeepFocusButton>
      }
    />
  );
}

export function ActivateDialog(): ReactElement {
  const { say } = usePhrasebook();
  const flow = usePlanCreation();
  const saving = useScreen((screen) => screen.saving);
  const running = useEnduragentStore((state) => state.coachChat.state?.plan?.active?.name ?? null);
  const connected = useEnduragentStore(
    (state) => state.coachChat.state?.plan?.creation?.calendarWindow != null,
  );
  const flexible = useEnduragentStore(
    (state) => state.coachChat.state?.plan?.creation?.draft?.mode === "flexible",
  );
  const syncToday = flexible
    ? say("coachChat.planCreation.untilApprove")
    : say("coachChat.planCreation.syncToday");
  const sync = !connected
    ? say("coachChat.planCreation.syncWait", { service: "intervals.icu" })
    : running === null
      ? syncToday
      : say("coachChat.planCreation.syncTomorrow");
  return (
    <Confirm
      kind="activate"
      title={say(
        running === null
          ? "coachChat.planCreation.activateTitle"
          : "coachChat.planCreation.replaceTitle",
      )}
      detail={
        running === null
          ? say("coachChat.planCreation.activateDetail")
          : say("coachChat.planCreation.replaceDetail", { name: running })
      }
      notes={flexible ? [say("coachChat.planCreation.pickDaily"), sync] : [sync]}
      cancel={say("coachChat.planCreation.cancel")}
      confirm={
        <KeepFocusButton
          variant="default"
          size="default"
          data-usage="plan-creation.confirm.activate"
          disabled={saving}
          onClick={flow.activate}
        >
          {say(
            running === null
              ? "coachChat.planCreation.activate"
              : "coachChat.planCreation.activateNew",
          )}
        </KeepFocusButton>
      }
    />
  );
}
