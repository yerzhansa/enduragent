import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, ComposerAction, ComposerControls, ComposerInput } from "@enduragent/ui";
import { Paperclip, Square } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import { isTooLong } from "../../coach-chat/actions";
import { draftFiles } from "../../coach-chat/state";
import { useEnduragentStore } from "../../state/store";
import { Attachments, readyToSend } from "./Attachments";
import { WaitingMessages } from "./WaitingMessages";
import { KeepFocusButton } from "../kit-next/keep-focus";
import { followFocus } from "../focus-landing";

const ERROR_ID = "message-error";

function useAddedText(input: { readonly current: HTMLTextAreaElement | null }, added: () => void) {
  const shown = useEnduragentStore((state) => state.activeView === "chat");
  const prefill = useEnduragentStore((state) => state.composerPrefill);
  const clear = useEnduragentStore((state) => state.clearComposerPrefill);
  const addText = useEnduragentStore((state) => state.coachChatActions?.addText);
  const [waits, setWaits] = useState(false);
  useEffect(() => {
    if (addText !== undefined) setWaits(useEnduragentStore.getState().coachChat.text !== "");
  }, [addText]);
  useEffect(() => {
    if (prefill === null || addText === undefined) return;
    clear(prefill.revision);
    addText(prefill.text);
    setWaits(true);
  }, [prefill, addText, clear]);
  useEffect(() => {
    const box = input.current;
    if (!waits || !shown || box === null) return;
    setWaits(false);
    added();
    followFocus(box, null, { preventScroll: true });
    box.setSelectionRange(box.value.length, box.value.length);
    box.scrollTop = box.scrollHeight;
  }, [waits, shown, input, added]);
}

export function Composer(props: { readonly onNewest: () => void }): ReactElement {
  const { say } = usePhrasebook();
  const box = useRef<HTMLTextAreaElement>(null);
  const chat = useEnduragentStore((state) => state.coachChat);
  const actions = useEnduragentStore((state) => state.coachChatActions);
  useAddedText(box, props.onNewest);
  useEffect(() => {
    if (useEnduragentStore.getState().activeView === "chat") followFocus(box.current);
  }, []);

  const { text, state } = chat;
  const reply = state?.reply ?? null;
  const files = draftFiles(chat);
  const hasText = /\S/u.test(text);
  const canSend = (hasText || files.length > 0) && files.every(readyToSend);
  const refused = chat.actions.send;
  const error =
    isTooLong(text) || refused === "too-long"
      ? say("coachChat.composer.tooLong")
      : refused === undefined
        ? null
        : say("coachChat.actionFailed");
  const placeholder =
    state?.plan?.creation?.step === "draft"
      ? "coachChat.composer.draftPlaceholder"
      : "coachChat.composer.placeholder";

  const send = (): void => {
    if (!canSend || actions === null) return;
    const sent = actions.send(
      text,
      files.map(({ attachmentId }) => attachmentId),
    );
    if (sent) props.onNewest();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    const items = Array.from(event.clipboardData.items);
    if (!items.some(({ type }) => type.startsWith("image/"))) return;
    event.preventDefault();
    actions?.addFiles("paste");
  };
  const stop = (): void => {
    if (reply !== null) void actions?.act("stop", { kind: "stop", turnId: reply.turnId });
  };

  return (
    <div className="composer-shell grid min-h-0 grid-cols-[minmax(0,1fr)] rounded-card border border-line-2 bg-surface shadow-elev-2 transition-[border-color,box-shadow] duration-120 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20 motion-reduce:transition-none">
      <div className="composer-adjacent max-h-[min(40vh,320px)] min-h-0 divide-y divide-line overflow-y-auto overscroll-contain border-b border-line empty:hidden">
        <Attachments />
        <WaitingMessages />
      </div>
      <form
        className="composer"
        data-parity="composer"
        data-chat-attachment-dropzone="true"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <label className="sr-only" htmlFor="message">
          {say("coachChat.composer.label")}
        </label>
        <ComposerControls
          className="grid-rows-[auto] gap-1.5 pt-[calc(var(--row-inset)+1px)]"
          actions={
            <>
              <KeepFocusButton
                variant="ghost"
                size="icon-sm"
                className="-ml-1.5 text-ink-2"
                data-usage="chat.composer.attach"
                aria-label={say("coachChat.composer.attach")}
                disabled={chat.actions.files === "busy"}
                onClick={() => actions?.addFiles("choose")}
              >
                <Paperclip aria-hidden="true" />
              </KeepFocusButton>
              <span className="flex gap-2">
                {reply === null ? null : canSend ? (
                  <Button
                    variant="outline"
                    size="icon-lg"
                    data-usage="chat.composer.stop"
                    aria-label={say("coachChat.composer.stop")}
                    onClick={stop}
                  >
                    <Square className="size-2.5 fill-current stroke-none" aria-hidden="true" />
                  </Button>
                ) : (
                  <ComposerAction
                    mode="stop"
                    data-usage="chat.composer.stop"
                    aria-label={say("coachChat.composer.stop")}
                    onClick={stop}
                  />
                )}
                {reply !== null && !canSend ? null : (
                  <ComposerAction
                    mode="send"
                    data-usage="chat.composer.send"
                    aria-label={say("coachChat.composer.send")}
                    className="border-0 disabled:bg-sunk disabled:text-ink-3 disabled:opacity-100"
                    disabled={!canSend}
                  />
                )}
              </span>
            </>
          }
        >
          <div className="grid gap-1.5">
            <ComposerInput
              ref={box}
              id="message"
              data-parity="composer.textarea"
              rows={1}
              className="field-sizing-content overflow-y-auto placeholder:text-ink-2"
              placeholder={say(placeholder)}
              value={text}
              aria-invalid={error === null ? undefined : true}
              aria-describedby={error === null ? undefined : ERROR_ID}
              onChange={(event) => actions?.type(event.currentTarget.value)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
            />
            {error === null ? null : (
              <p role="alert" id={ERROR_ID} className="m-0 text-xs text-danger">
                {error}
              </p>
            )}
          </div>
        </ComposerControls>
      </form>
    </div>
  );
}
