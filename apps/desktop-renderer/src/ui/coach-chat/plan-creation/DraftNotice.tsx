import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from "react";
import { chatNotice, leavesRoomForDraftLine } from "../../../coach-chat/notice";
import { draftUnseen, hasWorkouts, visibleStep } from "../../../coach-chat/plan-creation";
import { coachSetup } from "../../../state/onboarding-slice";
import { useEnduragentStore } from "../../../state/store";
import { holdFocus, moveFocus } from "../../focus-landing";
import { PILL_HEIGHT } from "../scroll";
import { ActivateOpenerContext, usePlanCreation, useScreen } from "./parts";

const LEAST_LOG_ABOVE = 2 * PILL_HEIGHT;

function handFocusOver(leaving: HTMLElement): void {
  const button = document.querySelector<HTMLElement>('[data-opens-confirm="activate"]');
  const log = document.querySelector<HTMLElement>('[role="log"]');
  const place = button?.getBoundingClientRect();
  const view = log?.getBoundingClientRect();
  const inView =
    place !== undefined &&
    view !== undefined &&
    place.top >= view.top &&
    place.bottom <= view.bottom;
  if (button === null || !inView || button.matches(":disabled")) holdFocus(leaving, log);
  else moveFocus(button, { leaving }, { preventScroll: true });
}

function useRoomForLine(
  log: RefObject<HTMLElement | null>,
  strip: RefObject<HTMLElement | null>,
  due: boolean,
): boolean {
  const [room, setRoom] = useState(true);
  const height = useRef(0);
  useLayoutEffect(() => {
    const view = log.current;
    if (!due || view === null) return;
    const measure = (): void => {
      if (view.clientHeight === 0) return;
      height.current = strip.current?.offsetHeight ?? height.current;
      const left = view.scrollHeight - view.scrollTop - view.clientHeight;
      setRoom(left > height.current && view.clientHeight >= height.current + LEAST_LOG_ABOVE);
    };
    measure();
    const sizes = new ResizeObserver(measure);
    for (const node of [view, view.firstElementChild, strip.current]) {
      if (node !== null) sizes.observe(node);
    }
    view.addEventListener("scroll", measure, { passive: true });
    return () => {
      sizes.disconnect();
      view.removeEventListener("scroll", measure);
    };
  }, [log, strip, due, room]);
  return room;
}

function DraftLine(props: { readonly changed: boolean }): ReactElement {
  const { say } = usePhrasebook();
  const flow = usePlanCreation();
  const busy = useScreen((screen) => screen.saving || screen.limits?.reading === true);
  const opener = useContext(ActivateOpenerContext);
  const line = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = line.current;
    return () => {
      if (node?.contains(document.activeElement) === true) handFocusOver(node);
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
        <Button
          type="button"
          variant="outline"
          size="xs"
          data-usage="plan-creation.show-draft"
          onClick={flow.showDraft}
        >
          {say("coachChat.planCreation.notice.showDraft")}
        </Button>
      ) : (
        <Button
          type="button"
          size="xs"
          aria-haspopup="dialog"
          data-usage="plan-creation.activate-in-line"
          disabled={busy}
          onClick={(event) => {
            if (opener !== null) opener.current = event.currentTarget;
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
  readonly log: RefObject<HTMLElement | null>;
}): ReactElement | null {
  const model = useEnduragentStore((state) => state.coachChat.state?.plan?.creation ?? null);
  const allowed = useEnduragentStore((state) =>
    leavesRoomForDraftLine(
      chatNotice(state.coachChat, coachSetup(state)),
      state.freeCoachFlows.buyCredits,
    ),
  );
  const due = useScreen(
    ({ buttonInView, editing }) =>
      allowed &&
      buttonInView === false &&
      model !== null &&
      visibleStep(model, editing) === "draft" &&
      hasWorkouts(model),
  );
  const changed = useScreen((screen) => draftUnseen(screen, model));
  const strip = useRef<HTMLDivElement>(null);
  const room = useRoomForLine(props.log, strip, due);
  if (!due || !room) return null;
  return (
    <div ref={strip} className="pointer-events-auto bg-bg px-6 max-md:px-4">
      <div className="mx-auto flex max-w-180 flex-col">
        <DraftLine changed={changed} />
      </div>
    </div>
  );
}
