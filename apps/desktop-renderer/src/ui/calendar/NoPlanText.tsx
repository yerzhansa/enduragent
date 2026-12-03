import type { PlanCalendarEndedPlan } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";

type Say = ReturnType<typeof usePhrasebook>["say"];

function endedSummary(summary: NonNullable<PlanCalendarEndedPlan["summary"]>, say: Say): string {
  const removed =
    summary.removed === 0
      ? say("plan.calendar.ended.removedNone")
      : say("plan.calendar.ended.removed", { count: summary.removed });
  return summary.kept === 0
    ? say("plan.calendar.ended.summaryNoneKept", { removed })
    : say("plan.calendar.ended.summary", {
        removed,
        kept: say("plan.calendar.ended.kept", { count: summary.kept }),
      });
}

export function NoPlanText(props: { readonly ended: PlanCalendarEndedPlan | null }): ReactElement {
  const { say } = usePhrasebook();
  const { ended } = props;
  if (ended === null) {
    return (
      <>
        <h2 className="m-0 text-sm font-semibold text-ink">{say("plan.calendar.noPlan.title")}</h2>
        <p className="m-0 text-sm text-ink-2">{say("plan.calendar.noPlan.body")}</p>
      </>
    );
  }
  return (
    <>
      <h2 className="m-0 text-sm font-semibold text-ink">{say("plan.calendar.ended.title")}</h2>
      {ended.summary === null ? null : (
        <p className="m-0 text-sm text-ink-2">{endedSummary(ended.summary, say)}</p>
      )}
    </>
  );
}
