import { usePhrasebook } from "@enduragent/i18n/react";
import { Button } from "@enduragent/ui";
import type { ReactElement } from "react";
import { localTodayDateKey } from "../../calendar/dates";
import type { ActivityReviewActions } from "../../state/activity-review-slice";
import { useEnduragentStore } from "../../state/store";
import { useReviewText } from "./review-text";

function yearOf(dateKey: number): number {
  return Math.floor(dateKey / 10_000);
}

function LastChecked(props: {
  readonly todayDateKey: number;
  readonly checkedAtMs: number | null;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useReviewText();
  const checkedAtMs = props.checkedAtMs;
  const day = checkedAtMs === null ? null : localTodayDateKey(new Date(checkedAtMs));
  return (
    <span className="text-xs text-ink-2" aria-live="polite" data-last-checked="">
      {checkedAtMs === null || day === null
        ? null
        : day === props.todayDateKey
          ? say("activity.review.waiting.lastChecked", { time: text.clock(checkedAtMs) })
          : say("activity.review.waiting.lastCheckedOn", {
              time: text.clock(checkedAtMs),
              date: text.writtenDay(day, yearOf(day) !== yearOf(props.todayDateKey)),
            })}
    </span>
  );
}

export function WaitingForFile(props: {
  readonly todayDateKey: number;
  readonly checkedAtMs: number | null;
  readonly actions: ActivityReviewActions | null;
}): ReactElement {
  const { say } = usePhrasebook();
  const sync = useEnduragentStore((store) => store.sync);
  const title = say("activity.review.waiting.title");
  return (
    <section
      className="flex flex-col gap-2 rounded-card border border-line bg-surface px-4.5 py-4"
      aria-label={title}
      data-waiting-for-file=""
    >
      <strong className="text-base">{title}</strong>
      <p className="m-0 text-sm text-ink-2">{say("activity.review.waiting.body")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={sync.busy || sync.disabled || props.actions === null}
          data-usage="review.sync.check-now"
          onClick={() => props.actions?.checkNow()}
        >
          {say("activity.review.waiting.checkNow")}
        </Button>
        <LastChecked todayDateKey={props.todayDateKey} checkedAtMs={props.checkedAtMs} />
      </div>
    </section>
  );
}
