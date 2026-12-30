import type {
  LifeHappenedOption,
  PlanCalendarLifeHappened,
  PlanCalendarWorkout,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger, cn } from "@enduragent/ui";
import {
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import type { PlanCalendarRead } from "../../calendar/grid";
import {
  lifeHappenedReach,
  shownOptions,
  todayConfirm,
  type LifeHappenedReach,
} from "../../calendar/life-happened";
import { useEnduragentStore } from "../../state/store";
import { moveFocus } from "../focus-landing";
import { KeepFocusPlainButton } from "../kit-next/keep-focus";
import { useCalendarText } from "./calendar-text";
import { TodayConfirm, type TodayShown } from "./LifeHappenedConfirms";
import { useMainSet } from "./WorkoutContent";

type Say = ReturnType<typeof usePhrasebook>["say"];
type Applied = NonNullable<PlanCalendarLifeHappened["applied"]>;

const OPTION_LABEL: Readonly<Record<LifeHappenedOption, CatalogKey>> = {
  "only-45-min": "plan.calendar.lifeHappened.only45.label",
  "cant-ride": "plan.calendar.lifeHappened.cantRide.label",
  "tired-or-sick": "plan.calendar.lifeHappened.tiredOrSick.label",
};

const RESULT: Readonly<Record<"rest" | "pool", Readonly<Record<LifeHappenedReach, CatalogKey>>>> = {
  rest: {
    sent: "plan.calendar.lifeHappened.result.rest.sent",
    waiting: "plan.calendar.lifeHappened.result.rest.waiting",
    plan: "plan.calendar.lifeHappened.result.rest.plan",
  },
  pool: {
    sent: "plan.calendar.lifeHappened.result.pool.sent",
    waiting: "plan.calendar.lifeHappened.result.pool.waiting",
    plan: "plan.calendar.lifeHappened.result.pool.plan",
  },
};

const RIDE_RESULT: Readonly<Record<LifeHappenedReach, CatalogKey>> = {
  sent: "plan.calendar.lifeHappened.result.ride.sent",
  waiting: "plan.calendar.lifeHappened.result.ride.waiting",
  plan: "plan.calendar.lifeHappened.result.ride.plan",
};

function optionDetail(option: LifeHappenedOption, view: PlanCalendarLifeHappened): CatalogKey {
  switch (option) {
    case "only-45-min":
      return view.original.kind === "hard" || view.original.kind === "ftp-test"
        ? "plan.calendar.lifeHappened.only45.workout"
        : "plan.calendar.lifeHappened.only45.steady";
    case "cant-ride":
      return "plan.calendar.lifeHappened.cantRide.detail";
    case "tired-or-sick":
      return "plan.calendar.lifeHappened.tiredOrSick.detail";
  }
}

function resultText(applied: Applied, say: Say): string {
  const reach = lifeHappenedReach(applied.intervals);
  const now = applied.now;
  return now.kind === "ride"
    ? say(RIDE_RESULT[reach], { minutes: Math.round(now.durationS / 60) })
    : say(RESULT[now.kind][reach]);
}

export function todayShown(
  view: PlanCalendarLifeHappened,
  workout: PlanCalendarWorkout | undefined,
): TodayShown {
  const copy = workout?.copy;
  const edited = copy?.kind === "changed-in-intervals" && copy.change === "edited" ? copy : null;
  return {
    name: edited?.name ?? workout?.name ?? view.original.name,
    seconds: edited?.durationS ?? workout?.durationS ?? view.original.durationS,
  };
}

function ResultLine(props: {
  readonly applied: Applied;
  readonly busy: boolean;
  readonly onUndo: () => void;
}): ReactElement {
  const { say } = usePhrasebook();
  return (
    <div
      className="flex items-center gap-2 rounded-ctl bg-ink px-2.5 py-2 text-xs text-surface"
      data-parity="life-happened-result"
    >
      <span role="status" className="flex-1">
        {resultText(props.applied, say)}
      </span>
      {props.applied.undo ? (
        <KeepFocusPlainButton
          className="h-7 cursor-pointer rounded-ctl border border-surface bg-transparent px-2.5 text-xs text-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-64 aria-disabled:opacity-64"
          disabled={props.busy}
          onClick={props.onUndo}
          data-usage="calendar.today.undo"
          data-parity="life-happened-undo"
        >
          {say("plan.calendar.lifeHappened.undo")}
        </KeepFocusPlainButton>
      ) : null}
    </div>
  );
}

const CHOICE =
  "flex w-full cursor-pointer flex-col items-start rounded-ctl border bg-surface px-2.5 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand disabled:cursor-default aria-disabled:cursor-default";

function Options(props: {
  readonly view: PlanCalendarLifeHappened;
  readonly busy: boolean;
}): ReactElement {
  const { say } = usePhrasebook();
  const actions = useEnduragentStore((state) => state.lifeHappenedActions);
  const applied = props.view.applied?.option ?? null;
  return (
    <div className="flex flex-col gap-1.5">
      <p className="m-0 text-xs font-semibold tracking-wide text-ink-2 uppercase">
        {say("plan.calendar.lifeHappened.eyebrow")}
      </p>
      {shownOptions(props.view).map((option) => (
        <KeepFocusPlainButton
          key={option}
          aria-pressed={applied === option}
          disabled={props.busy}
          className={cn(
            CHOICE,
            applied === option ? "border-brand bg-brand-soft" : "border-line-2",
          )}
          onClick={() => {
            if (applied !== option) actions?.tap(option);
          }}
          data-usage="calendar.today.option"
          data-parity="life-happened-option"
          data-option={option}
        >
          <span className="text-sm font-medium text-ink">{say(OPTION_LABEL[option])}</span>
          <span className="text-xs text-ink-2">{say(optionDetail(option, props.view))}</span>
        </KeepFocusPlainButton>
      ))}
    </div>
  );
}

function Header(props: {
  readonly read: PlanCalendarRead;
  readonly view: PlanCalendarLifeHappened;
  readonly workout: PlanCalendarWorkout | undefined;
  readonly shown: TodayShown;
}): ReactElement {
  const { say } = usePhrasebook();
  const text = useCalendarText();
  const { view, read } = props;
  const main = useMainSet(
    props.workout?.content,
    read.ftp?.watts ?? (read.startFtp?.kind === "sets" ? read.startFtp.watts : null),
  );
  const off = view.applied !== null && view.applied.now.kind !== "ride";
  const title = off
    ? say("plan.calendar.lifeHappened.card.rest")
    : say("plan.calendar.lifeHappened.title", {
        name: props.shown.name,
        duration: text.duration(props.shown.seconds),
      });
  const line = off
    ? say("plan.calendar.lifeHappened.was", {
        name: view.original.name,
        duration: text.duration(view.original.durationS),
      })
    : view.confirm
      ? say("plan.calendar.lifeHappened.editedLine")
      : main === null
        ? say("plan.calendar.lifeHappened.today")
        : say("plan.calendar.lifeHappened.todayMain", { main });
  return (
    <div>
      <PopoverTitle className="m-0 text-sm font-semibold text-ink">{title}</PopoverTitle>
      <p className="m-0 text-xs text-ink-2">{line}</p>
    </div>
  );
}

function useFocusStaysOnCard() {
  const box = useRef<HTMLDivElement>(null);
  const inside = useRef(false);
  const clicked = useRef(false);
  useLayoutEffect(() => {
    const card = box.current?.parentElement;
    if (card == null) return;
    const pointer = (): void => {
      clicked.current = true;
    };
    const key = (): void => {
      clicked.current = false;
    };
    card.addEventListener("pointerdown", pointer, true);
    card.addEventListener("keydown", key, true);
    return () => {
      card.removeEventListener("pointerdown", pointer, true);
      card.removeEventListener("keydown", key, true);
    };
  }, []);
  useLayoutEffect(() => {
    const node = box.current;
    if (node === null) return;
    const card = node.parentElement ?? node;
    const active = document.activeElement;
    const strayed = active === card ? !clicked.current : !card.contains(active);
    if (inside.current && strayed) {
      const option =
        node.querySelector<HTMLElement>('[data-option][aria-pressed="true"]') ??
        node.querySelector<HTMLElement>("[data-option]");
      moveFocus(option === null || option.matches(":disabled") ? card : option, {
        leaving: card,
      });
    }
    inside.current = card.contains(document.activeElement);
  });
  return {
    ref: box,
    onFocus: () => {
      inside.current = true;
    },
  };
}

function PopoverBody(props: {
  readonly read: PlanCalendarRead;
  readonly view: PlanCalendarLifeHappened;
  readonly workout: PlanCalendarWorkout | undefined;
  readonly onDetails: (() => void) | null;
}): ReactElement {
  const { say } = usePhrasebook();
  const state = useEnduragentStore((store) => store.lifeHappened);
  const actions = useEnduragentStore((store) => store.lifeHappenedActions);
  const library = useEnduragentStore((store) => store.planLibrary.value);
  const { read, view } = props;
  const confirm = todayConfirm(read, library);
  const shown = todayShown(view, props.workout);
  const applied = view.applied;
  const offer = applied?.keepEasyOffer ?? null;
  const focus = useFocusStaysOnCard();
  return (
    <div className="contents" {...focus}>
      <Header read={read} view={view} workout={props.workout} shown={shown} />
      {applied !== null && confirm?.kind !== "tap" ? (
        <ResultLine applied={applied} busy={state.busy} onUndo={() => actions?.tap("undo")} />
      ) : null}
      {confirm === null ? null : (
        <TodayConfirm read={read} view={view} confirm={confirm} shown={shown} busy={state.busy} />
      )}
      {confirm === null && offer !== null ? (
        <KeepFocusPlainButton
          disabled={state.busy}
          className={cn(CHOICE, "border-brand")}
          onClick={() => actions?.keepEasy()}
          data-usage="calendar.keep-easy.start"
          data-parity="keep-easy-offer"
        >
          <span className="text-sm font-medium text-brand">
            {say("plan.calendar.lifeHappened.keepEasy.offer")}
          </span>
          <span className="text-xs text-ink-2">
            {say("plan.calendar.lifeHappened.keepEasy.offerDetail")}
          </span>
        </KeepFocusPlainButton>
      ) : null}
      {confirm === null ? <Options view={view} busy={state.busy} /> : null}
      {confirm === null && applied === null && read.calendarConnected ? (
        <p className="m-0 text-xs text-ink-2" data-parity="life-happened-footnote">
          {say("plan.calendar.lifeHappened.footnote")}
        </p>
      ) : null}
      {state.error === null ? null : (
        <p
          role="alert"
          className="m-0 rounded-ctl border border-danger bg-danger/10 px-2.5 py-2 text-xs text-danger"
          data-parity="life-happened-error"
        >
          {say(
            state.error === "changed"
              ? "plan.calendar.lifeHappened.error.changed"
              : "plan.calendar.lifeHappened.error.failed",
          )}
        </p>
      )}
      {confirm === null && props.onDetails !== null ? (
        <button
          type="button"
          className="cursor-pointer self-start border-0 bg-transparent p-0 text-xs text-brand underline underline-offset-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
          onClick={props.onDetails}
          data-usage="calendar.today.details"
          data-parity="life-happened-details"
        >
          {say("plan.calendar.lifeHappened.details")}
        </button>
      ) : null}
    </div>
  );
}

export function LifeHappenedCard(props: {
  readonly read: PlanCalendarRead;
  readonly view: PlanCalendarLifeHappened;
  readonly workout: PlanCalendarWorkout | undefined;
  readonly trigger: ComponentProps<typeof PopoverTrigger>;
  readonly children: ReactNode;
  readonly onDetails: ((planWorkoutId: string) => void) | null;
}): ReactElement {
  const state = useEnduragentStore((store) => store.lifeHappened);
  const actions = useEnduragentStore((store) => store.lifeHappenedActions);
  const library = useEnduragentStore((store) => store.planLibrary.value);
  const { read, view, workout, onDetails } = props;
  const wide = todayConfirm(read, library) !== null;
  return (
    <Popover
      open={state.open === "today"}
      onOpenChange={(open) => {
        if (open) actions?.open("today");
        else actions?.close();
      }}
    >
      <PopoverTrigger
        {...props.trigger}
        data-usage="calendar.today.open"
        data-parity="life-happened-card"
      >
        {props.children}
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        className={cn("gap-2.5 border-line p-3", wide ? "w-86.5" : "w-80.5")}
        data-parity="life-happened-popover"
      >
        <PopoverBody
          read={read}
          view={view}
          workout={workout}
          onDetails={
            onDetails === null || workout === undefined
              ? null
              : () => {
                  actions?.close();
                  onDetails(workout.id);
                }
          }
        />
      </PopoverContent>
    </Popover>
  );
}
