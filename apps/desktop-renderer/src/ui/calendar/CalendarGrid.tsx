import type {
  PlanCalendarActivity,
  PlanCalendarKeptWorkout,
  PlanCalendarWasPlanned,
  PlanCalendarWorkout,
} from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { cn } from "@enduragent/ui";
import {
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { reviewRange } from "../../activity-review/rides";
import { daysBetween, weekdayOrder, type FirstDayOfWeek } from "../../calendar/dates";
import {
  rowLabel,
  type CalendarDay,
  type CalendarRow,
  type PlanCalendarRead,
} from "../../calendar/grid";
import { restCards } from "../../calendar/life-happened";
import { canDropOn } from "../../calendar/move";
import { useCalendarText, type CalendarText } from "./calendar-text";
import { CARD, CardBody, FRAME, OPEN_TODAY, OPENS, type WorkoutLook } from "./calendar-card";
import { LifeHappenedCard } from "./LifeHappenedCard";
import { OffTodayCard, wasProps, withWas, type TodayTrigger } from "./LifeHappenedCells";
import { raceRoleText } from "./race-text";
import { RowLabelCell } from "./RowLabelCell";

export interface CalendarMoving {
  readonly workoutId: string;
  readonly toDateKey: number;
  readonly fromDateKey: number;
  readonly swapIds: readonly string[];
  readonly landed: boolean;
}

interface Dragging {
  readonly workout: PlanCalendarWorkout | null;
  readonly over: number | null;
  readonly moving: CalendarMoving | null;
  start(workout: PlanCalendarWorkout): void;
  enter(dateKey: number | null): void;
  end(): void;
  drop(dateKey: number): void;
}

const MOVE_TYPE = "application/x-enduragent-workout";

function activityDuration(
  activities: readonly PlanCalendarActivity[],
  activityId: string,
): number | null {
  return activities.find((activity) => activity.activityId === activityId)?.durationS ?? null;
}

type Say = ReturnType<typeof usePhrasebook>["say"];

function changedLook(
  workout: PlanCalendarWorkout,
  planned: string | null,
  say: Say,
  text: CalendarText,
): WorkoutLook | null {
  const copy = workout.copy;
  if (copy.kind !== "changed-in-intervals") return null;
  if (copy.change === "deleted") {
    return {
      frame: "ghost-alert",
      detail: planned,
      status: { tone: "warn", text: say("plan.calendar.copy.deleted") },
      opens: true,
    };
  }
  if (copy.change === "moved" && copy.toDateKey !== null) {
    return {
      frame: "ghost",
      detail: null,
      status: {
        tone: "muted",
        text: say("plan.calendar.copy.moved", { date: text.weekdayDayMonth(copy.toDateKey) }),
      },
      opens: false,
    };
  }
  return {
    frame: "changed",
    detail:
      planned === null || copy.durationS === null || copy.durationS === workout.durationS
        ? planned
        : say("plan.calendar.copy.editedLength", {
            intervals: text.duration(copy.durationS),
            plan: planned,
          }),
    status: { tone: "warn", text: say("plan.calendar.copy.changed") },
    opens: true,
  };
}

function plannedLook(
  workout: PlanCalendarWorkout,
  planned: string | null,
  say: Say,
  text: CalendarText,
): WorkoutLook {
  const frame = workout.copy.kind === "plan-only" ? "plan-only" : "sent";
  if (workout.lastWrite === "failed") {
    return {
      frame,
      detail: planned,
      status: { tone: "danger", text: say("plan.calendar.copy.notSent") },
      opens: false,
    };
  }
  const moved = workout.movedByYou;
  return {
    frame,
    detail: planned,
    status:
      moved === null
        ? null
        : {
            tone: "muted",
            text: say("plan.calendar.copy.movedByYou", {
              weekday:
                Math.abs(daysBetween(moved.fromDateKey, workout.dateKey)) > 6
                  ? text.weekdayDay(moved.fromDateKey)
                  : text.weekday(text.isoWeekdayOf(moved.fromDateKey)),
            }),
          },
    opens: false,
  };
}

function useWorkoutLook(): (
  workout: PlanCalendarWorkout,
  activities: readonly PlanCalendarActivity[],
  text: CalendarText,
) => WorkoutLook {
  const { say } = usePhrasebook();
  return (workout, activities, text) => {
    const planned =
      workout.race !== undefined
        ? raceRoleText(workout.race, say)
        : workout.durationS === null
          ? null
          : text.duration(workout.durationS);
    const outcome = workout.outcome;
    const changed = changedLook(workout, planned, say, text);
    switch (outcome.kind) {
      case "done-as-planned":
      case "done-differently":
        return {
          frame: "sent",
          detail:
            outcome.actualDurationS === null
              ? planned
              : planned === null
                ? text.duration(outcome.actualDurationS)
                : say("plan.calendar.doneOf", {
                    done: text.duration(outcome.actualDurationS),
                    planned,
                  }),
          status:
            outcome.kind === "done-as-planned"
              ? { tone: "ok", text: say("plan.calendar.outcome.doneAsPlanned") }
              : { tone: "warn", text: say("plan.calendar.outcome.doneDifferently") },
          opens: false,
        };
      case "race":
        return {
          frame: "sent",
          detail:
            outcome.actualDurationS === null
              ? say("plan.calendar.outcome.race")
              : say("plan.calendar.outcome.raceLength", {
                  duration: text.duration(outcome.actualDurationS),
                }),
          status: null,
          opens: false,
        };
      case "missed":
        return (
          changed ?? {
            frame: "missed",
            detail:
              planned === null
                ? say("plan.calendar.outcome.noActivity")
                : say("plan.calendar.outcome.missedDetail", { planned }),
            status: { tone: "danger", text: say("plan.calendar.outcome.missed") },
            opens: false,
          }
        );
      case "is-this-it": {
        const seconds = activityDuration(activities, outcome.activityId);
        return {
          frame: "ask",
          detail:
            seconds === null
              ? say("plan.calendar.outcome.rideSynced")
              : say("plan.calendar.outcome.rideSyncedLength", { duration: text.duration(seconds) }),
          status: { tone: "brand", text: say("plan.calendar.outcome.isThisIt") },
          opens: false,
        };
      }
      case "not-synced-yet":
        return (
          changed ?? {
            frame: "sent",
            detail: planned,
            status: { tone: "muted", text: say("plan.calendar.outcome.notSyncedYet") },
            opens: false,
          }
        );
      case "moved":
        return {
          frame: "sent",
          detail: planned,
          status: {
            tone: "muted",
            text: say("plan.calendar.outcome.moved", {
              date: text.weekdayDayMonth(outcome.toDateKey),
            }),
          },
          opens: false,
        };
      case "removed-by-you":
        return {
          frame: "ghost",
          detail: planned,
          status: { tone: "muted", text: say("plan.calendar.outcome.removedByYou") },
          opens: false,
        };
      case "planned":
        return changed ?? plannedLook(workout, planned, say, text);
    }
  };
}

function WorkoutCard(props: {
  readonly workout: PlanCalendarWorkout;
  readonly activities: readonly PlanCalendarActivity[];
  readonly highlighted: boolean;
  readonly selected: boolean;
  readonly text: CalendarText;
  readonly onOpen: (planWorkoutId: string) => void;
  readonly drag: Dragging;
  readonly preview?: boolean;
  readonly was?: PlanCalendarWasPlanned;
  readonly today?: TodayTrigger;
}): ReactElement {
  const { say } = usePhrasebook();
  const shown = withWas(
    useWorkoutLook()(props.workout, props.activities, props.text),
    props.workout,
    props.was,
    say,
    props.text,
  );
  const look = shown.look;
  const { drag, workout } = props;
  const beingMoved =
    props.preview !== true &&
    (drag.moving?.workoutId === workout.id || drag.moving?.swapIds.includes(workout.id) === true);
  const landed = props.preview === true && drag.moving?.landed === true;
  const draggable = props.preview !== true && workout.movable && !look.opens;
  const ghost = look.frame === "ghost" || look.frame === "ghost-alert";
  const interactive = props.preview !== true && (look.opens || !ghost);
  const shared = {
    className: cn(
      CARD,
      FRAME[look.frame],
      interactive && OPENS,
      props.highlighted && "border-brand",
      draggable && "cursor-grab",
      beingMoved && "border-dashed opacity-45",
      props.preview === true && !landed && "shadow-elev-2 outline-2 outline-offset-1 outline-brand",
      props.selected && "outline-2 outline-offset-1 outline-brand",
      props.today !== undefined && OPEN_TODAY,
    ),
    "data-workout-id": props.preview === true ? undefined : workout.id,
    "data-move-preview": props.preview === true && !landed ? workout.id : undefined,
    "data-move-landed": landed ? workout.id : undefined,
    "data-outcome": workout.outcome.kind,
    "data-copy": workout.copy.kind,
    "data-highlighted": props.highlighted ? "" : undefined,
    "aria-label": beingMoved
      ? say("plan.calendar.move.beingMoved", { name: workout.name })
      : undefined,
    draggable: draggable ? true : undefined,
    onDragStart: draggable
      ? (event: DragEvent<HTMLElement>) => {
          event.dataTransfer.setData(MOVE_TYPE, workout.id);
          event.dataTransfer.effectAllowed = "move";
          drag.start(workout);
        }
      : undefined,
    onDragEnd: draggable ? () => drag.end() : undefined,
  };
  const body = <CardBody name={props.workout.name} look={look} was={shown.was} />;
  if (interactive && props.today !== undefined) {
    return (
      <LifeHappenedCard
        read={props.today.read}
        view={props.today.view}
        workout={workout}
        trigger={{ ...shared, type: "button" }}
        onDetails={props.onOpen}
      >
        {body}
      </LifeHappenedCard>
    );
  }
  return interactive ? (
    <button
      type="button"
      {...shared}
      aria-haspopup={look.opens ? undefined : "dialog"}
      aria-expanded={props.selected}
      onClick={() => props.onOpen(props.workout.id)}
    >
      {body}
    </button>
  ) : (
    <div {...shared}>{body}</div>
  );
}

function MovedInCard(props: {
  readonly workout: PlanCalendarWorkout;
  readonly selected: boolean;
  readonly text: CalendarText;
  readonly onOpen: (planWorkoutId: string) => void;
}): ReactElement {
  const { say } = usePhrasebook();
  const { workout, text } = props;
  const copy = workout.copy;
  const seconds =
    copy.kind === "changed-in-intervals" ? (copy.durationS ?? workout.durationS) : null;
  const from = say("plan.calendar.copy.movedFrom", { date: text.weekdayDay(workout.dateKey) });
  const look: WorkoutLook = {
    frame: "changed",
    detail:
      seconds === null ? from : `${text.duration(seconds)}${say("plan.calendar.separator")}${from}`,
    status: { tone: "warn", text: say("plan.calendar.copy.movedIn") },
    opens: true,
  };
  return (
    <button
      type="button"
      className={cn(
        CARD,
        FRAME.changed,
        OPENS,
        props.selected && "outline-2 outline-offset-1 outline-brand",
      )}
      data-moved-in={workout.id}
      aria-expanded={props.selected}
      onClick={() => props.onOpen(workout.id)}
    >
      <CardBody
        name={copy.kind === "changed-in-intervals" && copy.name !== null ? copy.name : workout.name}
        look={look}
      />
    </button>
  );
}

function ActivityCard(props: {
  readonly activity: PlanCalendarActivity;
  readonly withPlan: boolean;
  readonly reviewable: boolean;
  readonly text: CalendarText;
  readonly onOpen: (activityId: string) => void;
}): ReactElement {
  const { say } = usePhrasebook();
  const { activity, text } = props;
  const name = activity.name ?? say("plan.calendar.activity.untitled");
  const parts = [
    activity.durationS === null ? null : text.duration(activity.durationS),
    activity.distanceM === null || activity.distanceM < 500
      ? null
      : text.kilometres(activity.distanceM),
  ].filter((part): part is string => part !== null);
  const className = cn(
    CARD,
    "border",
    props.withPlan ? "border-line-2 bg-sunk" : "border-sunk bg-sunk",
    props.reviewable && OPENS,
  );
  const body = (
    <>
      <span className="font-semibold text-ink">{name}</span>
      {parts.length === 0 ? null : (
        <span className="text-ink-2">{parts.join(say("plan.calendar.separator"))}</span>
      )}
      {props.withPlan ? (
        <span className="text-ink-2">{say("plan.calendar.activity.extra")}</span>
      ) : null}
    </>
  );
  return props.reviewable ? (
    <button
      type="button"
      className={className}
      data-activity-id={activity.activityId}
      aria-label={say("plan.calendar.activity.open", {
        name,
        day: text.weekdayDayMonth(activity.dateKey),
      })}
      onClick={() => props.onOpen(activity.activityId)}
    >
      {body}
    </button>
  ) : (
    <div className={className} data-activity-id={activity.activityId}>
      {body}
    </div>
  );
}

function KeptCard(props: {
  readonly workout: PlanCalendarKeptWorkout;
  readonly text: CalendarText;
}): ReactElement {
  const { say } = usePhrasebook();
  const { workout, text } = props;
  return (
    <div className={cn(CARD, FRAME.sent)} data-kept-workout-id={workout.planWorkoutId}>
      <CardBody
        name={workout.name}
        look={{
          frame: "sent",
          detail: workout.durationS === null ? null : text.duration(workout.durationS),
          status: { tone: "muted", text: say("plan.calendar.copy.keptAsYours") },
          opens: false,
        }}
      />
    </div>
  );
}

function DayCell(props: {
  readonly day: CalendarDay;
  readonly read: PlanCalendarRead;
  readonly highlighted: ReadonlySet<string>;
  readonly selected: string | null;
  readonly text: CalendarText;
  readonly onOpen: (planWorkoutId: string) => void;
  readonly onOpenActivity: (activityId: string) => void;
  readonly drag: Dragging;
}): ReactElement {
  const { say } = usePhrasebook();
  const { day, read, text, drag } = props;
  const reviewFrom = reviewRange(read.todayDateKey).startDateKey;
  const dragged = drag.workout;
  const accepts = dragged !== null && canDropOn(read, dragged, day.dateKey);
  const moving = drag.moving;
  const landedIds = moving?.landed === true ? [moving.workoutId, ...moving.swapIds] : [];
  const workouts = day.workouts.filter((workout) => !landedIds.includes(workout.id));
  const incoming = (read.plan?.workouts ?? []).filter(
    (workout) =>
      moving !== null &&
      ((moving.toDateKey === day.dateKey && workout.id === moving.workoutId) ||
        (moving.fromDateKey === day.dateKey && moving.swapIds.includes(workout.id))),
  );
  const lifeHappened = read.plan?.lifeHappened ?? null;
  const today = lifeHappened?.dateKey === day.dateKey ? lifeHappened : null;
  const offToday =
    today !== null &&
    today.applied !== null &&
    today.applied.now.kind !== "ride" &&
    !workouts.some((workout) => workout.id === today.planWorkoutId);
  const rested = restCards(
    read,
    day.dateKey,
    workouts.map((workout) => workout.id),
  );
  const number = text.dayOfMonth(day.dateKey);
  const heading =
    day.today === "today"
      ? say("plan.calendar.day.today", { day: number })
      : day.weekStarts !== null
        ? say("plan.calendar.day.weekStarts", { day: number, week: day.weekStarts.index })
        : number;
  const empty =
    workouts.length === 0 &&
    day.movedIn.length === 0 &&
    day.activities.length === 0 &&
    day.kept.length === 0 &&
    incoming.length === 0 &&
    !offToday &&
    rested.length === 0;
  return (
    <div
      className={cn(
        "relative flex min-h-23 flex-col gap-1 border-t border-l border-line p-1.25",
        day.today === "today" && "bg-brand-soft",
        day.place === "before-plan" && "bg-sunk",
        day.weekStarts !== null &&
          "before:absolute before:inset-y-0 before:left-0 before:w-0.75 before:bg-brand",
        accepts && drag.over === day.dateKey && "outline-2 -outline-offset-2 outline-brand",
      )}
      data-date-key={day.dateKey}
      data-drop-target={accepts && drag.over === day.dateKey ? "" : undefined}
      role="cell"
      onDragOver={(event) => {
        if (!accepts) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        if (drag.over !== day.dateKey) drag.enter(day.dateKey);
      }}
      onDragLeave={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node && event.currentTarget.contains(next))) drag.enter(null);
      }}
      onDrop={(event) => {
        if (!accepts) return;
        event.preventDefault();
        drag.drop(day.dateKey);
      }}
    >
      <span
        className={cn(
          "text-xs",
          day.today === "today" || day.weekStarts !== null
            ? "font-semibold text-brand"
            : "text-ink-2",
        )}
      >
        {heading}
      </span>
      {offToday && today !== null ? <OffTodayCard read={read} view={today} text={text} /> : null}
      {workouts.map((workout) => (
        <WorkoutCard
          key={workout.id}
          workout={workout}
          activities={read.activities}
          highlighted={props.highlighted.has(workout.id)}
          selected={props.selected === workout.id}
          text={text}
          onOpen={props.onOpen}
          drag={drag}
          {...wasProps(read, workout, today)}
        />
      ))}
      {incoming.map((workout) => (
        <WorkoutCard
          key={`preview-${workout.id}`}
          workout={workout}
          activities={read.activities}
          highlighted={false}
          selected={false}
          text={text}
          onOpen={props.onOpen}
          drag={drag}
          preview
        />
      ))}
      {day.movedIn.map((workout) => (
        <MovedInCard
          key={`in-${workout.id}`}
          workout={workout}
          selected={props.selected === workout.id}
          text={text}
          onOpen={props.onOpen}
        />
      ))}
      {rested.map((entry) => (
        <div
          key={`was-${entry.dateKey}-${entry.planWorkoutId ?? entry.name}`}
          className={cn(CARD, FRAME.sent)}
          data-parity="was-planned-card"
        >
          <CardBody
            name={say("plan.calendar.lifeHappened.confirm.restDay")}
            look={{
              frame: "sent",
              detail: say("plan.calendar.lifeHappened.card.wasName", { name: entry.name }),
              status: null,
              opens: false,
            }}
          />
        </div>
      ))}
      {day.kept.map((workout) => (
        <KeptCard key={`kept-${workout.planWorkoutId}`} workout={workout} text={text} />
      ))}
      {day.activities.map((activity) => (
        <ActivityCard
          key={activity.activityId}
          activity={activity}
          withPlan={read.plan !== null}
          reviewable={activity.dateKey >= reviewFrom && activity.dateKey <= read.todayDateKey}
          text={text}
          onOpen={props.onOpenActivity}
        />
      ))}
      {empty && day.place === "in-plan" ? (
        <span className="p-0.5 text-xs text-ink-2">{say("plan.calendar.day.rest")}</span>
      ) : null}
      {empty && day.place === "before-plan" ? (
        <span className="p-0.5 text-xs text-ink-2">{say("plan.calendar.day.beforePlan")}</span>
      ) : null}
    </div>
  );
}

function GridScroller(props: {
  readonly selected: string | null;
  readonly children: ReactNode;
}): ReactElement {
  const scroller = useRef<HTMLDivElement>(null);
  const openedFrom = useRef<"data-workout-id" | "data-moved-in">("data-workout-id");
  const [more, setMore] = useState(false);
  const { selected } = props;
  useLayoutEffect(() => {
    const node = scroller.current;
    if (node === null || typeof ResizeObserver === "undefined") return;
    const fade = (): void => setMore(node.scrollLeft + node.clientWidth < node.scrollWidth - 1);
    const clicked = (event: MouseEvent): void => {
      const card =
        event.target instanceof Element
          ? event.target.closest("[data-moved-in], [data-workout-id]")
          : null;
      if (card === null) return;
      openedFrom.current = card.hasAttribute("data-moved-in") ? "data-moved-in" : "data-workout-id";
    };
    let width = -1;
    const resized = new ResizeObserver(() => {
      if (selected !== null && node.clientWidth !== width) {
        (
          node.querySelector(`[${openedFrom.current}="${selected}"]`) ??
          node.querySelector(`[data-workout-id="${selected}"], [data-moved-in="${selected}"]`)
        )?.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      width = node.clientWidth;
      fade();
    });
    resized.observe(node);
    node.addEventListener("scroll", fade, { passive: true });
    node.addEventListener("click", clicked, { capture: true });
    return () => {
      resized.disconnect();
      node.removeEventListener("scroll", fade);
      node.removeEventListener("click", clicked, { capture: true });
    };
  }, [selected]);
  return (
    <div className="relative">
      <div
        ref={scroller}
        className="overflow-x-auto scroll-pl-32 scroll-pr-6"
        data-calendar-scroller=""
      >
        {props.children}
      </div>
      {more ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-linear-to-l from-bg to-transparent"
          data-calendar-more=""
        />
      ) : null}
    </div>
  );
}

export function CalendarGrid(props: {
  readonly read: PlanCalendarRead;
  readonly rows: readonly CalendarRow[];
  readonly firstDay: FirstDayOfWeek;
  readonly highlighted: ReadonlySet<string>;
  readonly selected: string | null;
  readonly onOpen: (planWorkoutId: string) => void;
  readonly onOpenActivity: (activityId: string) => void;
  readonly moving: Dragging["moving"];
  readonly onMove: (workoutId: string, toDateKey: number) => void;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  const [dragged, setDragged] = useState<PlanCalendarWorkout | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const drag: Dragging = {
    workout: dragged,
    over,
    moving: props.moving,
    start: (workout) => setDragged(workout),
    enter: (dateKey) => setOver(dateKey),
    end: () => {
      setDragged(null);
      setOver(null);
    },
    drop: (dateKey) => {
      if (dragged !== null) props.onMove(dragged.id, dateKey);
      setDragged(null);
      setOver(null);
    },
  };
  return (
    <GridScroller selected={props.selected}>
      <div
        className="grid min-w-205 grid-cols-[128px_repeat(7,minmax(0,1fr))] overflow-clip rounded-card border border-line bg-surface"
        role="table"
        aria-label={say("sidebar.views.calendar")}
        tabIndex={-1}
        data-calendar-grid=""
      >
        <div
          className="sticky left-0 z-1 -mr-px border-r border-line bg-surface-2 px-2 py-1.5 text-xs text-ink-2"
          role="columnheader"
        >
          {props.read.plan === null
            ? say("plan.calendar.column.week")
            : say("plan.calendar.column.trainingWeek")}
        </div>
        {weekdayOrder(props.firstDay).map((weekday) => (
          <div
            key={weekday}
            className="border-l border-line bg-surface-2 px-2 py-1.5 text-xs text-ink-2"
            role="columnheader"
          >
            {text.weekday(weekday)}
          </div>
        ))}
        {props.rows.map((row) => (
          <div key={row.startDateKey} className="contents" role="row">
            <RowLabelCell
              label={rowLabel(row, props.read.todayDateKey)}
              row={row}
              today={props.read.todayDateKey}
              connected={props.read.calendarConnected}
              text={text}
            />
            {row.days.map((day) => (
              <DayCell
                key={day.dateKey}
                day={day}
                read={props.read}
                highlighted={props.highlighted}
                selected={props.selected}
                text={text}
                onOpen={props.onOpen}
                onOpenActivity={props.onOpenActivity}
                drag={drag}
              />
            ))}
          </div>
        ))}
      </div>
    </GridScroller>
  );
}
