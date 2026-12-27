import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, cn } from "@enduragent/ui";
import { useContext, useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import { hasWorkouts, visibleStep } from "../../../coach-chat/plan-creation";
import { shownDraft } from "../../../coach-chat/shown-draft";
import { useEnduragentStore } from "../../../state/store";
import { holdFocus, moveFocus } from "../../focus-landing";
import { ActivateReachContext, usePlanCreation, useScreen } from "./parts";

const CELL = "col-start-1 row-start-1 min-w-0";

function handFocusToDraft(leaving: HTMLElement): void {
  const button = document.querySelector<HTMLElement>('[data-opens-confirm="activate"]');
  if (button === null || button.matches(":disabled")) {
    holdFocus(leaving, document.querySelector<HTMLElement>('[role="log"]'));
  } else {
    moveFocus(button, { leaving }, { preventScroll: true });
  }
}

function DraftLine(props: { readonly changed: boolean }): ReactElement {
  const { say } = usePhrasebook();
  const flow = usePlanCreation();
  const busy = useScreen((screen) => screen.saving || screen.limits?.reading === true);
  const opener = useContext(ActivateReachContext)?.opener;
  const line = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = line.current;
    return () => {
      if (node?.contains(document.activeElement) === true) handFocusToDraft(node);
    };
  }, []);
  return (
    <div
      ref={line}
      role="status"
      data-chat-notice="draft"
      className="mb-2 flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-ctl border border-line bg-surface-2 p-row text-xs leading-4 text-ink-2"
    >
      <span className="min-w-0 flex-[1_1_200px] wrap-anywhere">
        {say(
          props.changed
            ? "coachChat.planCreation.notice.changed"
            : "coachChat.planCreation.notice.ready",
        )}
      </span>
      {props.changed ? (
        <Button type="button" variant="outline" size="xs" onClick={flow.showDraft}>
          {say("coachChat.planCreation.notice.showDraft")}
        </Button>
      ) : (
        <Button
          type="button"
          size="xs"
          aria-haspopup="dialog"
          disabled={busy}
          onClick={(event) => {
            if (opener !== undefined) opener.current = event.currentTarget;
            flow.openActivate();
          }}
        >
          {say("coachChat.planCreation.activate")}
        </Button>
      )}
    </div>
  );
}

export function DraftNotice(props: {
  readonly mayShow: boolean;
  readonly otherwise: ReactNode;
}): ReactElement {
  const reach = useContext(ActivateReachContext);
  const model = useEnduragentStore((state) => state.coachChat.state?.plan?.creation ?? null);
  const editing = useScreen((screen) => screen.editing);
  const shown =
    props.mayShow &&
    reach?.inView === false &&
    model !== null &&
    visibleStep(model, editing) === "draft" &&
    hasWorkouts(model);
  const changed =
    reach?.remembered?.creationId === model?.creationId &&
    reach?.remembered?.shown !== shownDraft(model);
  const replaced = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const leaving = replaced.current;
    if (!shown || leaving?.contains(document.activeElement) !== true) return;
    const button = line.current?.querySelector<HTMLElement>("button:not(:disabled)") ?? null;
    moveFocus(button, { leaving }, { preventScroll: true });
  }, [shown]);
  return (
    <div className="grid grid-cols-1">
      {props.otherwise === null ? null : (
        <div
          ref={replaced}
          inert={shown}
          aria-hidden={shown ? true : undefined}
          className={cn(CELL, shown && "invisible")}
        >
          {props.otherwise}
        </div>
      )}
      {shown ? (
        <div ref={line} className={cn(CELL, "grid")}>
          <DraftLine changed={changed} />
        </div>
      ) : null}
    </div>
  );
}
