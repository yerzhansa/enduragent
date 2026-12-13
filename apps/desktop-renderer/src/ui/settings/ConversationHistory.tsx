import type { ConversationHistoryScope, DeleteHistoryRefusal } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { useId, useRef, useState, type ReactElement, type RefObject } from "react";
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
import {
  conversationTurnBusy,
  type ConversationHistoryResult,
} from "../../state/conversation-history-slice";
import { useEnduragentStore } from "../../state/store";
import { usePlanDate } from "../plan-date";
import { settingsStyles as styles } from "./styles";

const SCOPES = [
  ["older-than-90-days", "settings.conversation.history.dialog.ninetyDays"],
  ["older-than-1-year", "settings.conversation.history.dialog.oneYear"],
  ["everything", "settings.conversation.history.dialog.everything"],
] as const satisfies readonly (readonly [ConversationHistoryScope, string])[];

const ROW_REASON = {
  "reply-running": "settings.conversation.history.refusal.row.replyRunning",
  "message-waiting": "settings.conversation.history.refusal.row.messageWaiting",
  "reply-stopped": "settings.conversation.history.refusal.row.replyStopped",
  "option-waiting": "settings.conversation.history.refusal.row.optionWaiting",
  "workout-sending": "settings.conversation.history.refusal.row.workoutSending",
} as const satisfies Record<DeleteHistoryRefusal, string>;

const RESULT_COPY = {
  deleted: "settings.conversation.history.result.deleted",
  busy: "settings.conversation.history.result.busy",
  "migration-incomplete": "settings.conversation.history.result.migrationIncomplete",
  failed: "settings.conversation.history.result.failed",
  "reply-running": "settings.conversation.history.refusal.dialog.replyRunning",
  "message-waiting": "settings.conversation.history.refusal.dialog.messageWaiting",
  "reply-stopped": "settings.conversation.history.refusal.dialog.replyStopped",
  "option-waiting": "settings.conversation.history.refusal.dialog.optionWaiting",
  "workout-sending": "settings.conversation.history.refusal.dialog.workoutSending",
} as const satisfies Record<ConversationHistoryResult, string>;

function DeleteHistoryDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly trigger: RefObject<HTMLButtonElement | null>;
}): ReactElement {
  const { say } = usePhrasebook();
  const actions = useEnduragentStore((state) => state.conversationHistoryActions);
  const deleting = useEnduragentStore((state) => state.conversationHistory.deleting);
  const result = useEnduragentStore((state) => state.conversationHistory.result);
  const busy = useEnduragentStore(conversationTurnBusy);
  const [scope, setScope] = useState<ConversationHistoryScope>("older-than-90-days");
  const cancel = useRef<HTMLButtonElement>(null);
  const name = useId();
  const refusal = result === null || result === "deleted" ? null : result;
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!deleting) props.onOpenChange(open);
      }}
    >
      <DialogContent
        className="w-[min(460px,calc(100vw-32px))] max-w-none gap-0 border-line p-6 shadow-elev-4 sm:max-w-none"
        showCloseButton={false}
        initialFocus={cancel}
        finalFocus={props.trigger}
        aria-busy={deleting ? "true" : undefined}
        data-delete-history-dialog=""
      >
        <DialogHeader className="gap-0">
          <DialogTitle className="mt-0 mb-3.5 text-lg font-semibold">
            {say("settings.conversation.history.dialog.title")}
          </DialogTitle>
          <DialogDescription className="m-0 leading-5">
            {say("settings.conversation.history.dialog.detail")}
          </DialogDescription>
        </DialogHeader>
        <fieldset className="m-0 mt-3.5 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-1 p-0 text-sm font-semibold text-ink">
            {say("settings.conversation.history.dialog.legend")}
          </legend>
          {SCOPES.map(([value, label]) => (
            <label key={value} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name={name}
                value={value}
                className="accent-brand"
                checked={scope === value}
                disabled={deleting}
                onChange={() => setScope(value)}
              />
              {say(label)}
            </label>
          ))}
        </fieldset>
        {refusal === null ? null : (
          <p className="mt-3.5 mb-0 text-xs text-danger" role="alert">
            {say(RESULT_COPY[refusal])}
          </p>
        )}
        <DialogFooter className="mx-0 mt-5 mb-0 flex-row justify-end rounded-none border-0 bg-transparent p-0">
          <DialogClose
            render={
              <Button
                ref={cancel}
                variant="outline"
                className="border-line bg-surface"
                size="default"
                disabled={deleting}
              />
            }
          >
            {say("common.cancel")}
          </DialogClose>
          <Button
            variant="destructive-solid"
            size="default"
            disabled={deleting || busy || actions === null}
            onClick={() => {
              void actions?.erase(scope).then((deleted) => {
                if (deleted) props.onOpenChange(false);
              });
            }}
          >
            {deleting
              ? say("settings.conversation.history.dialog.deleting")
              : say("settings.conversation.history.dialog.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ConversationHistoryRow(): ReactElement {
  const { say, format } = usePhrasebook();
  const planDate = usePlanDate();
  const summary = useEnduragentStore((state) => state.conversationHistory.summary);
  const result = useEnduragentStore((state) => state.conversationHistory.result);
  const deleting = useEnduragentStore((state) => state.conversationHistory.deleting);
  const actions = useEnduragentStore((state) => state.conversationHistoryActions);
  const busy = useEnduragentStore(conversationTurnBusy);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const detailId = useId();
  const refusal = summary.status === "ready" ? summary.refusal : undefined;
  const detail =
    summary.status === "loading"
      ? say("settings.conversation.history.loading")
      : summary.status === "unavailable"
        ? say("settings.conversation.history.unavailable")
        : summary.messages === 0 || summary.firstLocalDay === null
          ? say("settings.conversation.history.empty")
          : say("settings.conversation.history.detail", {
              count: summary.messages,
              messages: format.number(summary.messages),
              date: planDate(summary.firstLocalDay),
            });
  return (
    <div className={styles.row} data-conversation-history="">
      <div className={styles.label}>
        <span className={styles.rowTitle}>{say("settings.conversation.history.title")}</span>
        <span className={styles.rowDetail} id={detailId}>
          {detail}
        </span>
        {busy ? (
          <span className={styles.rowDetail}>{say("settings.conversation.history.busy")}</span>
        ) : null}
        <span className={styles.rowDetail} role="status" aria-live="polite">
          {refusal
            ? say(ROW_REASON[refusal])
            : result === "deleted" && !open
              ? say("settings.conversation.history.result.deleted")
              : ""}
        </span>
      </div>
      <Button
        ref={trigger}
        type="button"
        variant="outline"
        size="sm"
        className="bg-surface text-danger"
        aria-describedby={detailId}
        disabled={busy || Boolean(refusal) || deleting}
        onClick={() => {
          actions?.dismissResult();
          setOpen(true);
        }}
      >
        {say("settings.conversation.history.delete")}
      </Button>
      <DeleteHistoryDialog open={open} onOpenChange={setOpen} trigger={trigger} />
    </div>
  );
}
