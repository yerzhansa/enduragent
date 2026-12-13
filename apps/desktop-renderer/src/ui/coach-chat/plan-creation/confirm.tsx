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
import { useRef, type ReactElement, type ReactNode } from "react";
import { useEnduragentStore } from "../../../state/store";
import { usePlanCreation, useScreen } from "./parts";

function Confirm(props: {
  readonly kind: "discard" | "activate";
  readonly title: string;
  readonly detail: string;
  readonly note?: string;
  readonly cancel: string;
  readonly confirm: ReactNode;
}): ReactElement {
  const { say } = usePhrasebook();
  const flow = usePlanCreation();
  const open = useScreen((screen) => screen.confirm === props.kind);
  const saving = useScreen((screen) => screen.saving);
  const error = useScreen((screen) => (screen.confirm === props.kind ? screen.error : null));
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) flow.closeConfirm();
      }}
    >
      <DialogContent
        className="w-[min(420px,calc(100vw-32px))] max-w-none gap-0 border-line p-4 shadow-elev-4 sm:max-w-none"
        showCloseButton={false}
        initialFocus={cancel}
        finalFocus={false}
        aria-busy={saving ? "true" : undefined}
      >
        <DialogHeader className="gap-0">
          <DialogTitle className="mt-0 mb-inset text-xl font-semibold">{props.title}</DialogTitle>
          <DialogDescription className="m-0 leading-5">{props.detail}</DialogDescription>
          {props.note === undefined ? null : (
            <p className="mt-inset mb-0 text-sm leading-5 text-ink-2">{props.note}</p>
          )}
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
        <Button variant="destructive-solid" size="default" disabled={saving} onClick={flow.discard}>
          {say("coachChat.planCreation.discardCreation")}
        </Button>
      }
    />
  );
}

/** Names the Plan that runs now, from the Chat state. Activate sends the Draft on the screen. */
export function ActivateDialog(): ReactElement {
  const { say } = usePhrasebook();
  const flow = usePlanCreation();
  const saving = useScreen((screen) => screen.saving);
  const running = useEnduragentStore((state) => state.coachChat.state?.plan?.active?.name ?? null);
  const connected = useEnduragentStore(
    (state) => state.coachChat.state?.plan?.creation?.calendarWindow != null,
  );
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
      note={
        !connected
          ? say("coachChat.planCreation.syncWait", { service: "intervals.icu" })
          : running === null
            ? say("coachChat.planCreation.syncToday")
            : say("coachChat.planCreation.syncTomorrow")
      }
      cancel={say("coachChat.planCreation.cancel")}
      confirm={
        <Button variant="default" size="default" disabled={saving} onClick={flow.activate}>
          {say(
            running === null
              ? "coachChat.planCreation.activate"
              : "coachChat.planCreation.activateNew",
          )}
        </Button>
      }
    />
  );
}
