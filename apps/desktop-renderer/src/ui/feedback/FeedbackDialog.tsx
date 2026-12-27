import { ATHLETE_FEEDBACK_MAX_TEXT_CHARS } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  InfoTooltip,
} from "@enduragent/ui";
import { Check, LoaderCircle } from "lucide-react";
import { useId, useRef, useState, type ReactElement } from "react";
import { sendFeedback, type FeedbackOutcome } from "../../feedback/controller";
import { useEnduragentStore } from "../../state/store";
import { usageSharingActive } from "../../state/usage-slice";
import { recordUsage } from "../../usage-events/record";

export function FeedbackDialog(props: { readonly trigger: ReactElement }): ReactElement {
  const { say } = usePhrasebook();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<"writing" | "sending" | FeedbackOutcome>("writing");
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const sending = status === "sending";
  const linked = useEnduragentStore(usageSharingActive);

  const send = async (): Promise<void> => {
    setStatus("sending");
    const outcome = await sendFeedback(note);
    if (outcome === "sent") setNote("");
    setStatus(outcome);
    if (outcome === "failed") {
      recordUsage({ name: "error_shown", properties: { where: "feedback.send-failed" } });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (sending) return;
        if (next) {
          setStatus("writing");
          recordUsage({
            name: "feedback_opened",
            properties: { page: useEnduragentStore.getState().activeView },
          });
        }
        setOpen(next);
      }}
    >
      <DialogTrigger render={props.trigger} />
      <DialogContent
        className="flex w-[min(420px,calc(100vw-32px))] max-w-none flex-col gap-3.5 border-line sm:max-w-none"
        showCloseButton={false}
        initialFocus={field}
        aria-busy={sending ? "true" : undefined}
      >
        <DialogTitle className="m-0">{say("feedback.title")}</DialogTitle>
        {status === "sent" ? (
          <>
            <p className="m-0 flex items-center gap-2" role="status">
              <Check className="shrink-0 text-ok" size={16} aria-hidden="true" />
              {say("feedback.sent")}
            </p>
            <div className="flex justify-end pt-1.5">
              <DialogClose render={<Button data-usage="feedback.form.close" autoFocus />}>
                {say("feedback.close")}
              </DialogClose>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-1">
              <DialogDescription className="m-0">
                {say("feedback.detail", { product: "Enduragent" })}
              </DialogDescription>
              {linked ? (
                <InfoTooltip label={say("feedback.usageInfoLabel")}>
                  {say("feedback.usageInfo")}
                </InfoTooltip>
              ) : null}
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={id} className="text-xs font-medium">
                {say("feedback.label")}
              </label>
              <textarea
                ref={field}
                id={id}
                className="block field-sizing-content max-h-60 min-h-26 w-full resize-none overflow-y-auto rounded-ctl border border-input bg-surface px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-2 read-only:opacity-64 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"
                placeholder={say("feedback.placeholder")}
                value={note}
                readOnly={sending}
                onChange={(event) => {
                  setNote(event.target.value);
                  setStatus("writing");
                }}
              />
            </div>
            {status === "failed" || status === "too-long" ? (
              <p className="m-0 text-xs text-danger" role="alert">
                {status === "failed"
                  ? say("feedback.failed")
                  : say("feedback.tooLong", { limit: String(ATHLETE_FEEDBACK_MAX_TEXT_CHARS) })}
              </p>
            ) : null}
            <div className="flex justify-end gap-2 pt-1.5">
              <DialogClose
                render={
                  <Button
                    data-usage="feedback.form.cancel"
                    variant="outline"
                    className="bg-surface"
                    disabled={sending}
                  />
                }
              >
                {say("common.cancel")}
              </DialogClose>
              <Button
                data-usage="feedback.form.send"
                className="aria-disabled:opacity-100"
                disabled={sending || note.trim() === ""}
                focusableWhenDisabled={sending}
                onClick={() => void send()}
              >
                {sending ? (
                  <LoaderCircle
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : null}
                {sending ? say("feedback.sending") : say("feedback.send")}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
