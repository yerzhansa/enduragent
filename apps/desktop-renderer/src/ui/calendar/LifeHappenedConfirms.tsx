import type { PlanCalendarLifeHappened, PlanChangeModel } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import type { PlanCalendarRead } from "../../calendar/grid";
import { dateKeyOf, type LifeHappenedConfirm } from "../../calendar/life-happened";
import { useEnduragentStore } from "../../state/store";
import { useCalendarText, type CalendarText } from "./calendar-text";
import { WorkoutChangeConfirm, type WorkoutChangeFact } from "./WorkoutChangeConfirm";

type Say = ReturnType<typeof usePhrasebook>["say"];

export interface TodayShown {
  readonly name: string;
  readonly seconds: number;
}

function changedRows(change: PlanChangeModel, say: Say, text: CalendarText): WorkoutChangeFact[] {
  return change.diff.flatMap(({ workoutId, before, after }) => {
    const date = after?.date ?? before?.date ?? null;
    if (before === null || after === null || date === null) return [];
    return [
      {
        id: workoutId,
        label: text.weekdayDayMonth(dateKeyOf(date)),
        before: before.name,
        after: say("plan.calendar.lifeHappened.confirm.workout", {
          name: after.name,
          duration: text.duration(after.minutes * 60),
        }),
      },
    ];
  });
}

function tapAfter(change: PlanChangeModel): "only45" | "rest" | "pool" | "undo" {
  const intent = change.intent;
  if (intent.kind !== "life-happened") return "undo";
  if (intent.rule.kind === "date-duration") return "only45";
  if (intent.rule.kind === "original") return "undo";
  return change.diff.some(({ after }) => after !== null && after.date === null) ? "pool" : "rest";
}

function tapNow(view: PlanCalendarLifeHappened, shown: TodayShown, say: Say, text: CalendarText) {
  switch (view.applied?.now.kind) {
    case "rest":
      return say("plan.calendar.lifeHappened.confirm.restDay");
    case "pool":
      return say("plan.calendar.lifeHappened.confirm.pool");
    default:
      return text.duration(shown.seconds);
  }
}

function TapConfirm(props: {
  readonly view: PlanCalendarLifeHappened;
  readonly change: PlanChangeModel;
  readonly shown: TodayShown;
  readonly busy: boolean;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  const actions = useEnduragentStore((state) => state.lifeHappenedActions);
  const { view, shown } = props;
  const original = {
    name: view.original.name,
    duration: text.duration(view.original.durationS),
  };
  const after = tapAfter(props.change);
  const named = { name: shown.name };
  const [title, to] = {
    only45: [
      say("plan.calendar.lifeHappened.editedTitle.only45", named),
      say("plan.calendar.lifeHappened.confirm.minutes", { minutes: 45 }),
    ],
    rest: [
      say("plan.calendar.lifeHappened.editedTitle.rest", named),
      say("plan.calendar.lifeHappened.confirm.restDay"),
    ],
    pool: [
      say("plan.calendar.lifeHappened.editedTitle.pool", named),
      say("plan.calendar.lifeHappened.confirm.pool"),
    ],
    undo: [
      say("plan.calendar.lifeHappened.editedTitle.undo", original),
      say("plan.calendar.lifeHappened.confirm.workout", original),
    ],
  }[after];
  return (
    <WorkoutChangeConfirm
      title={title}
      facts={[
        {
          id: view.workoutId,
          label: text.weekdayDayMonth(view.dateKey),
          before: tapNow(view, shown, say, text),
          after: to,
        },
      ]}
      intervalsLine={say("plan.calendar.lifeHappened.confirm.replaces")}
      busy={props.busy}
      onApprove={() => actions?.approve()}
      onNotNow={() => actions?.notNow()}
      parity="edited-confirm"
    />
  );
}

export function TodayConfirm(props: {
  readonly read: PlanCalendarRead;
  readonly view: PlanCalendarLifeHappened;
  readonly confirm: LifeHappenedConfirm;
  readonly shown: TodayShown;
  readonly busy: boolean;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  const actions = useEnduragentStore((state) => state.lifeHappenedActions);
  const { change } = props.confirm;
  if (props.confirm.kind === "tap") {
    return <TapConfirm view={props.view} change={change} shown={props.shown} busy={props.busy} />;
  }
  const end = change.intent.kind === "no-hard-training" ? change.intent.end : null;
  return (
    <WorkoutChangeConfirm
      title={say("plan.calendar.lifeHappened.keepEasy.title", {
        date: end === null ? "" : text.weekdayDayMonth(dateKeyOf(end)),
      })}
      detail={say("plan.calendar.lifeHappened.keepEasy.endsSooner")}
      facts={changedRows(change, say, text)}
      empty={say("plan.calendar.lifeHappened.keepEasy.none")}
      intervalsLine={
        props.read.calendarConnected ? say("plan.calendar.lifeHappened.confirm.sends") : null
      }
      busy={props.busy}
      onApprove={() => actions?.approve()}
      onNotNow={() => actions?.notNow()}
      parity="keep-easy-confirm"
    />
  );
}

export function FeelBetterConfirm(props: {
  readonly read: PlanCalendarRead;
  readonly change: PlanChangeModel | null;
  readonly busy: boolean;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  const actions = useEnduragentStore((state) => state.lifeHappenedActions);
  return (
    <WorkoutChangeConfirm
      title={say("plan.calendar.lifeHappened.feelBetter.title")}
      facts={props.change === null ? [] : changedRows(props.change, say, text)}
      intervalsLine={
        props.read.calendarConnected ? say("plan.calendar.lifeHappened.confirm.sends") : null
      }
      busy={props.busy || props.change === null}
      onApprove={() => actions?.approve()}
      onNotNow={() => actions?.notNow()}
      parity="feel-better-confirm"
    />
  );
}
