import type { PlanChangeModel, PlanningReadModel } from "@enduragent/coach-contract";
import { Button } from "@enduragent/ui";
import { useRef, useState, type ReactElement, type Ref } from "react";
import { localTodayDateKey } from "../../calendar/dates";
import { inThisTrainingWeekOrNext, type CompactWorkoutChange } from "../../chat/compact-change";
import type { RunningPlan } from "../../chat/timeline-dividers";
import type { ChatActions } from "../../state/chat-slice";
import { useEnduragentStore } from "../../state/store";
import { CardReceipt, CoachCardShell } from "./coach-card-shell";
import { useCardText } from "./card-text";

function runningPlan(model: PlanningReadModel | null): RunningPlan | null {
  if (model?.status !== "ready" || model.plan?.lifecycle !== "active") return null;
  return {
    name: model.plan.name,
    startDateKey: model.plan.startDateKey,
    totalWeeks: model.plan.totalWeeks,
  };
}

export function CompactPlanChangeCard(props: {
  readonly change: PlanChangeModel;
  readonly compact: CompactWorkoutChange;
  readonly actions: ChatActions | null;
  readonly busy: boolean;
  readonly paused: boolean;
  readonly pausedReason: string | undefined;
  readonly calendarConnected: boolean;
  readonly headingRef: Ref<HTMLHeadingElement>;
}): ReactElement | null {
  const text = useCardText();
  const cardActions = useEnduragentStore((store) => store.coachCardActions);
  const planning = useEnduragentStore((store) => store.planSurface.value);
  const [notNowBusy, setNotNowBusy] = useState(false);
  const answeredHere = useRef(false);
  const { change, compact } = props;
  const day = text.weekday(compact.dateKey);
  const onIntervals =
    props.calendarConnected &&
    inThisTrainingWeekOrNext(runningPlan(planning), localTodayDateKey(), compact.dateKey);
  if (change.status === "applied") {
    const values = { day, workout: compact.name, duration: text.minutes(compact.afterMinutes) };
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <CardReceipt cardType="plan-change" answeredNow={answeredHere.current}>
          {onIntervals
            ? text.say("chat.card.workoutChange.approved", values)
            : text.say("chat.card.workoutChange.approvedLocal", values)}
        </CardReceipt>
        {change.undo?.eligible ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={props.paused || props.busy || props.actions === null}
            aria-describedby={props.pausedReason}
            onClick={() =>
              props.actions?.previewPlanChange({ kind: "inverse", changeId: change.changeId })
            }
          >
            {text.say("chat.planChange.undo")}
          </Button>
        ) : null}
      </div>
    );
  }
  if (change.status === "cancelled") {
    return (
      <CardReceipt cardType="plan-change" answeredNow={answeredHere.current}>
        {text.say("chat.card.workoutChange.notApplied", {
          day,
          workout: compact.name,
          duration: text.minutes(compact.beforeMinutes),
        })}
      </CardReceipt>
    );
  }
  const navigationKey = `plan-change:${change.changeId}`;
  const busy = props.busy || notNowBusy;
  return (
    <CoachCardShell
      cardType="plan-change"
      eyebrow={text.say("chat.card.workoutChange.eyebrow")}
      title={text.say("chat.card.workoutChange.title", {
        day,
        workout: compact.name,
        duration: text.minutes(compact.afterMinutes),
      })}
      headingRef={props.headingRef}
      pendingNavigationKey={navigationKey}
      actionsDescribedBy={props.paused ? props.pausedReason : undefined}
      body={onIntervals ? text.say("chat.card.workoutChange.intervals") : undefined}
      actions={[
        {
          id: "approve",
          label: text.say("chat.card.workoutChange.approve"),
          emphasis: "primary",
          disabled: props.paused || busy || props.actions === null,
          onClick: () => {
            answeredHere.current = true;
            props.actions?.applyPlanChange("apply");
          },
        },
        {
          id: "not-now",
          label: text.say("chat.card.workoutChange.notNow"),
          disabled: busy || cardActions === null,
          onClick: () => {
            if (cardActions === null) return;
            answeredHere.current = true;
            setNotNowBusy(true);
            void cardActions.notNow(change.changeId).finally(() => setNotNowBusy(false));
          },
        },
      ]}
    >
      <div className="flex min-w-0 items-baseline justify-between gap-3 border-y border-line py-3 text-sm leading-5">
        <span className="min-w-0 text-ink-2 [overflow-wrap:anywhere]">
          {text.say("chat.card.workoutChange.row", {
            date: text.weekdayDayMonth(compact.dateKey),
            workout: compact.name,
          })}
        </span>
        <span className="shrink-0 font-semibold text-ink tabular-nums">
          {text.say("chat.card.workoutChange.difference", {
            before: text.minutes(compact.beforeMinutes),
            after: text.minutes(compact.afterMinutes),
          })}
        </span>
      </div>
    </CoachCardShell>
  );
}
