import type { Message } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { LoaderCircle } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { freeCoachView, type FreeCoachWindowView } from "../../free-coach/view";
import { useEnduragentStore } from "../../state/store";

export type GoogleWaitPlacement = "settings" | "delete" | "reply";

const LINK_CLASS =
  "cursor-pointer border-0 bg-transparent p-0 text-left text-xs font-medium text-ink-2 underline underline-offset-3 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-64 motion-reduce:transition-none";

function waitsForBrowser(view: FreeCoachWindowView, placement: GoogleWaitPlacement): boolean {
  if (placement === "delete") return view.erase?.phase === "google-for-erase";
  if (view.signIn !== null) return view.signIn.phase === "waiting-for-browser";
  return view.flows.running === "sign-in";
}

export function GoogleWaitStatus(props: {
  readonly placement: GoogleWaitPlacement;
  readonly line?: Message;
  readonly heading?: ReactNode;
}): ReactElement {
  const { say } = usePhrasebook();
  const view = useEnduragentStore(freeCoachView);
  const actions = useEnduragentStore((state) => state.freeCoachActions);
  const { placement } = props;
  const controlsOff = actions === null || !waitsForBrowser(view, placement);
  const reply = placement === "reply";
  const spinner = (
    <LoaderCircle
      aria-hidden="true"
      className={`${reply ? "size-3.5" : "size-3"} shrink-0 animate-spin motion-reduce:animate-none`}
    />
  );
  const waiting = say("coachChat.setup.waitingForBrowser");
  const cancel = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      data-google-wait-cancel=""
      data-usage="free-coach.sign-in.cancel"
      disabled={controlsOff}
      onClick={() => actions?.cancel()}
    >
      {say("coachChat.setup.cancelSignIn")}
    </Button>
  );
  const reopen = (
    <button
      type="button"
      className={LINK_CLASS}
      data-usage="free-coach.sign-in.reopen"
      disabled={controlsOff}
      onClick={() => actions?.reopen()}
    >
      {say("coachChat.setup.signInAgainPage")}
    </button>
  );

  if (reply) {
    return (
      <div data-google-wait="reply" className="flex min-w-0 flex-col gap-2.5">
        {props.line === undefined ? null : <p className="m-0 text-sm">{say(props.line)}</p>}
        <div className="flex min-w-0 flex-wrap items-center gap-2 pt-1">
          <span
            role="status"
            aria-live="polite"
            data-sign-in-phase="waiting-for-browser"
            className="inline-flex items-center gap-2 text-sm text-ink-2"
          >
            {spinner}
            {waiting}
          </span>
          {cancel}
          {reopen}
        </div>
      </div>
    );
  }

  const status = (
    <p
      role="status"
      aria-live="polite"
      className={`${placement === "delete" ? "mt-2" : "mt-[7px]"} mb-0 flex items-center gap-2 text-xs text-ink-2`}
    >
      {spinner}
      {waiting}
    </p>
  );
  const link = <div className="mt-2">{reopen}</div>;

  if (placement === "delete") {
    return (
      <div
        data-google-wait="delete"
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-7 gap-y-3"
      >
        <div data-google-wait-text="" className="min-w-52 flex-1">
          {props.heading}
          <p className="mt-1 mb-0 text-xs text-ink-2">
            {props.line === undefined ? null : say(props.line)}
          </p>
          {status}
          {link}
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{cancel}</div>
      </div>
    );
  }

  return (
    <div data-google-wait="settings" className="min-w-0">
      <div className="flex min-w-0 flex-wrap items-center gap-x-7 gap-y-3">
        <div className="min-w-52 flex-1 text-xs leading-normal text-ink-2">
          <p className="m-0 flex items-center gap-1">
            <span className="min-w-0">{props.line === undefined ? null : say(props.line)}</span>
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{cancel}</div>
      </div>
      {status}
      {link}
    </div>
  );
}
