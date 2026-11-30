import type { PlanChangeModel } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import type { ReactElement } from "react";
import { useEnduragentStore } from "../../state/store";
import { useCalendarText } from "../calendar/calendar-text";
import { keptDay, markedRows } from "./KeptEdit";

const OUTLINE = "border-line bg-surface";

export function PendingChangeActions(props: {
  readonly change: PlanChangeModel;
  readonly navigationKey: string | undefined;
  readonly busy: boolean;
  readonly paused: boolean;
  readonly pausedReason: string | undefined;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  const actions = useEnduragentStore((store) => store.chatActions);
  const coachChange = useEnduragentStore((store) => store.coachChangeActions);
  const leftoverFtp = props.change.intent.kind === "ftp";
  const marked = markedRows(props.change);
  const firstMarked = marked[0];
  const cancel = (
    <Button
      variant="outline"
      className={OUTLINE}
      disabled={props.busy || actions === null}
      onClick={() => actions?.applyPlanChange("cancel")}
    >
      {say("common.cancel")}
    </Button>
  );
  if (firstMarked !== undefined) {
    const approving = props.paused || props.busy || coachChange === null;
    return (
      <div
        className="mt-row flex flex-wrap gap-inset"
        data-pending-navigation-source={props.navigationKey}
      >
        <Button
          disabled={approving}
          aria-describedby={props.pausedReason}
          onClick={() => coachChange?.approve("replace-edits")}
        >
          {say("chat.planChange.keptEdit.approve", { count: props.change.diff.length })}
        </Button>
        {marked.length < props.change.diff.length ? (
          <Button
            variant="outline"
            className={OUTLINE}
            disabled={approving}
            aria-describedby={props.pausedReason}
            onClick={() => coachChange?.approve("keep-edits")}
          >
            {marked.length === 1
              ? say("chat.planChange.keptEdit.keepDay", { day: keptDay(firstMarked, text) })
              : say("chat.planChange.keptEdit.keepEdits", { count: marked.length })}
          </Button>
        ) : null}
        {cancel}
      </div>
    );
  }
  return (
    <>
      <div
        className="mt-row flex flex-wrap gap-inset"
        data-pending-navigation-source={props.navigationKey}
      >
        {cancel}
        {leftoverFtp ? null : (
          <Button
            disabled={props.paused || props.busy || actions === null}
            aria-describedby={props.pausedReason}
            onClick={() => actions?.applyPlanChange("apply")}
          >
            {say("chat.planChange.apply")}
          </Button>
        )}
      </div>
      {leftoverFtp ? (
        <p className="m-0 text-xs text-ink-2">{say("chat.planChange.ftpElsewhere")}</p>
      ) : null}
    </>
  );
}
