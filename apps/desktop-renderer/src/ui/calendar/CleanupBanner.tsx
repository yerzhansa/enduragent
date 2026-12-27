import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, buttonVariants, cn } from "@enduragent/ui";
import type { ReactElement } from "react";
import type { CleanupBannerState, CleanupStep } from "../../calendar/cleanup-controller";
import { recordUsage } from "../../usage-events/record";

export const INTERVALS_CALENDAR_HREF = "https://intervals.icu/calendar";

function useStepLine(): (step: CleanupStep) => string {
  const { say } = usePhrasebook();
  return (step) => {
    switch (step.kind) {
      case "removing":
        return say("plan.calendar.approve.replace.removing", { count: step.count });
      case "checking":
        return say("plan.calendar.approve.replace.checking", { count: step.count });
      case "sending":
        return say("plan.calendar.approve.sending", { count: step.count });
    }
  };
}

export function CleanupBanner(props: {
  readonly state: Exclude<CleanupBannerState, { kind: "hidden" }>;
  readonly onRetry: () => void;
}): ReactElement {
  const { say, format } = usePhrasebook();
  const stepLine = useStepLine();
  const { state } = props;
  const replaced = (failure: Extract<CleanupBannerState, { kind: "failed" }>): string => {
    const count = failure.left;
    const time = format.date(new Date(failure.failedAtMs), { hour: "numeric", minute: "2-digit" });
    if (count === 0) {
      switch (failure.reason) {
        case "refused":
          return say("plan.calendar.cleanup.unchecked.refused", { time });
        case "no-answer":
          return say("plan.calendar.cleanup.unchecked.noAnswer", { time });
        case null:
          return say("plan.calendar.cleanup.unchecked.unknown", { time });
      }
    }
    switch (failure.reason) {
      case "refused":
        return say("plan.calendar.cleanup.refused", { count, time });
      case "no-answer":
        return say("plan.calendar.cleanup.noAnswer", { count, time });
      case null:
        return say("plan.calendar.cleanup.unknown", { count, time });
    }
  };
  const ended = (failure: Extract<CleanupBannerState, { kind: "failed" }>): string => {
    const count = failure.left;
    const time = format.date(new Date(failure.failedAtMs), { hour: "numeric", minute: "2-digit" });
    if (count === 0) {
      switch (failure.reason) {
        case "refused":
          return say("plan.calendar.cleanup.ended.unchecked.refused", { time });
        case "no-answer":
          return say("plan.calendar.cleanup.ended.unchecked.noAnswer", { time });
        case null:
          return say("plan.calendar.cleanup.ended.unchecked.unknown", { time });
      }
    }
    switch (failure.reason) {
      case "refused":
        return say("plan.calendar.cleanup.ended.refused", { count, time });
      case "no-answer":
        return say("plan.calendar.cleanup.ended.noAnswer", { count, time });
      case null:
        return say("plan.calendar.cleanup.ended.unknown", { count, time });
    }
  };
  const lead =
    state.closed === "replaced"
      ? say("plan.calendar.cleanup.lead")
      : state.left === 0
        ? say("plan.calendar.cleanup.ended.uncheckedLead")
        : say("plan.calendar.cleanup.ended.lead", { count: state.left });
  const detail =
    state.kind === "retrying"
      ? stepLine(state.step)
      : state.closed === "ended"
        ? ended(state)
        : replaced(state);
  return (
    <div
      className="@container rounded-card border border-line-2 bg-surface px-3.5 py-2.5 text-sm text-ink"
      data-cleanup-banner={state.kind}
    >
      <div className="flex min-w-0 flex-col items-start gap-2 @min-[38rem]:flex-row @min-[38rem]:items-center @min-[38rem]:gap-3.5">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-warn" aria-hidden="true" />
          <p className="m-0 min-w-0 flex-1" role="status" aria-live="polite">
            <strong>{lead}</strong> {detail}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2 pl-4.5 @min-[38rem]:pl-0">
          <Button
            type="button"
            disabled={state.kind === "retrying"}
            data-usage="calendar.cleanup.retry"
            onClick={props.onRetry}
          >
            {say("plan.calendar.approve.retry")}
          </Button>
          <a
            className={cn(buttonVariants({ variant: "outline" }))}
            data-usage="calendar.cleanup.open-intervals"
            onClick={() =>
              recordUsage({
                name: "external_link_opened",
                properties: { target: "intervals-calendar" },
              })
            }
            href={INTERVALS_CALENDAR_HREF}
            target="_blank"
            rel="noopener noreferrer"
          >
            {say("plan.calendar.cleanup.open")}
          </a>
        </div>
      </div>
    </div>
  );
}
