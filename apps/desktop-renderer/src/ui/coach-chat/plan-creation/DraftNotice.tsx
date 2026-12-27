import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import { useContext, type ReactElement, type ReactNode } from "react";
import { hasWorkouts, visibleStep } from "../../../coach-chat/plan-creation";
import { useEnduragentStore } from "../../../state/store";
import { followFocus } from "../../focus-landing";
import { ActivateReachContext, usePlanCreation, useScreen } from "./parts";

function showDraft(): void {
  const button = document.querySelector<HTMLElement>('[data-opens-confirm="activate"]');
  button?.scrollIntoView({ block: "center" });
  followFocus(button, null, { preventScroll: true });
}

export function DraftNotice(props: { readonly otherwise: ReactNode }): ReactNode {
  const { say } = usePhrasebook();
  const flow = usePlanCreation();
  const inView = useContext(ActivateReachContext)?.inView ?? true;
  const model = useEnduragentStore((state) => state.coachChat.state?.plan?.creation ?? null);
  const editing = useScreen((screen) => screen.editing);
  const busy = useScreen((screen) => screen.saving || screen.limits?.reading === true);
  const changed = useScreen((screen) => screen.draftChanged);
  if (inView || model === null || visibleStep(model, editing) !== "draft" || !hasWorkouts(model)) {
    return props.otherwise;
  }
  const line: ReactElement = (
    <div
      role="status"
      data-chat-notice="draft"
      className="mb-2 flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-ctl border border-line bg-surface-2 p-row text-xs leading-4 text-ink-2"
    >
      <span className="min-w-0 flex-[1_1_200px] wrap-anywhere">
        {say(
          changed ? "coachChat.planCreation.notice.changed" : "coachChat.planCreation.notice.ready",
        )}
      </span>
      {changed ? (
        <Button type="button" variant="outline" size="xs" onClick={showDraft}>
          {say("coachChat.planCreation.notice.showDraft")}
        </Button>
      ) : (
        <Button
          type="button"
          size="xs"
          aria-haspopup="dialog"
          disabled={busy}
          onClick={flow.openActivate}
        >
          {say("coachChat.planCreation.activate")}
        </Button>
      )}
    </div>
  );
  return line;
}
